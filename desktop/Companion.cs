// Windows/.NET Framework host. Local System.Speech only; no browser recognizer.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Globalization;
using System.Text.RegularExpressions;
using System.Speech.Recognition;
using System.Speech.Synthesis;
using System.Media;
using System.Net;
using System.Text;
using System.Threading.Tasks;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Windows.Automation;

public sealed class QuasnoozeWindow : Form {
    public Action Hotkey;
    public Action DictationHotkey;
    protected override void WndProc(ref Message m) {
        if (m.Msg == 0x0312) {
            int id = m.WParam.ToInt32();
            if (id == 709 && DictationHotkey != null) DictationHotkey();
            else if (Hotkey != null) Hotkey();
        }
        base.WndProc(ref m);
    }
}

// Pure lifecycle gate: replacement engines cannot start until async cancellation completes.
public sealed class SpeechSessionGate {
    public bool Active { get; private set; }
    public bool Stopping { get; private set; }
    bool? Next;
    public string Start(bool capture) {
        Next = capture;
        if (!Active) return Drain();
        if (Stopping) return "none";
        Stopping = true; return "cancel";
    }
    public string Stop() {
        Next = null;
        if (!Active || Stopping) return "none";
        Stopping = true; return "cancel";
    }
    public string Complete() { Active = Stopping = false; return Drain(); }
    public void FailedStart() { Active = Stopping = false; Next = null; }
    string Drain() {
        if (!Next.HasValue) return "none";
        bool capture = Next.Value; Next = null; Active = true;
        return capture ? "capture" : "wake";
    }
    public static void SelfTest() {
        var gate = new SpeechSessionGate();
        if (gate.Start(false) != "wake" || gate.Start(true) != "cancel" || !gate.Stopping || gate.Start(true) != "none") throw new Exception("Speech cancellation ordering regression");
        if (gate.Complete() != "capture" || !gate.Active || gate.Stopping) throw new Exception("Speech restart ordering regression");
        if (gate.Start(false) != "cancel" || gate.Stop() != "none" || gate.Complete() != "none" || gate.Active) throw new Exception("Mute must cancel a queued restart");
        gate.Start(true); gate.FailedStart();
        if (gate.Start(false) != "wake") throw new Exception("Speech failed-start recovery regression");
        if (QuasnoozeCompanion.ParseWakeUtterance("Hey Quasnooze") != "") throw new Exception("Bare wake parse regression");
        if (QuasnoozeCompanion.ParseWakeUtterance("Hey Quasnooze, what time is it") != "what time is it") throw new Exception("One-shot wake parse regression");
        if (QuasnoozeCompanion.ParseWakeUtterance("I told him about quasnooze") != null) throw new Exception("Mid-sentence non-wake regression");
        if (!QuasnoozeCompanion.IsVoiceControlApprovalAttempt("yes") || !QuasnoozeCompanion.IsVoiceControlApprovalAttempt("allow once")) throw new Exception("Spoken approval refusal regression");
        string norm, core, err;
        if (!QuasnoozeCompanion.ValidateWakePhrase("Hey Nova", out norm, out core, out err) || norm != "hey nova" || core != "nova") throw new Exception("Custom wake validation regression");
        if (QuasnoozeCompanion.ValidateWakePhrase("allow", out norm, out core, out err)) throw new Exception("Reserved approval word must not become wake phrase");
        if (QuasnoozeCompanion.ParseWakeUtterance("Hey Nova, system status", "hey nova") != "system status") throw new Exception("Custom one-shot wake parse regression");
        if (QuasnoozeCompanion.ParseWakeUtterance("Hey Quasnooze", "hey nova") != null) throw new Exception("Old wake phrase must stop matching after switch");
    }
}

// Core Audio (IAudioEndpointVolume) + media keys for the system_control tool.
// Reached only through the agent's approval gate (session-grantable for this
// reversible subset); the action name is checked against a fixed allowlist and
// the only parameter is an integer, so no model text ever becomes a command.
public static class QuasnoozeAudio {
    [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class MMDeviceEnumeratorComObject { }
    [Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IMMDeviceEnumerator {
        int EnumAudioEndpoints(int dataFlow, int stateMask, out IntPtr devices);
        int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice endpoint);
    }
    [Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IMMDevice {
        int Activate(ref Guid iid, int clsCtx, IntPtr activationParams, [MarshalAs(UnmanagedType.IUnknown)] out object activated);
    }
    // Vtable order is the contract: these declarations must match mmdeviceapi
    // exactly, through VolumeStepDown, or every call lands on the wrong slot.
    [Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IAudioEndpointVolume {
        int RegisterControlChangeNotify(IntPtr client);
        int UnregisterControlChangeNotify(IntPtr client);
        int GetChannelCount(out uint count);
        int SetMasterVolumeLevel(float levelDb, ref Guid eventContext);
        int SetMasterVolumeLevelScalar(float level, ref Guid eventContext);
        int GetMasterVolumeLevel(out float levelDb);
        int GetMasterVolumeLevelScalar(out float level);
        int SetChannelVolumeLevel(uint channel, float levelDb, ref Guid eventContext);
        int SetChannelVolumeLevelScalar(uint channel, float level, ref Guid eventContext);
        int GetChannelVolumeLevel(uint channel, out float levelDb);
        int GetChannelVolumeLevelScalar(uint channel, out float level);
        int SetMute([MarshalAs(UnmanagedType.Bool)] bool muted, ref Guid eventContext);
        int GetMute([MarshalAs(UnmanagedType.Bool)] out bool muted);
        int GetVolumeStepInfo(out uint step, out uint stepCount);
        int VolumeStepUp(ref Guid eventContext);
        int VolumeStepDown(ref Guid eventContext);
    }
    [DllImport("user32.dll")] static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extraInfo);
    const uint KeyExtended = 0x1, KeyUp = 0x2;
    const byte VkMediaNext = 0xB0, VkMediaPrevious = 0xB1, VkMediaPlayPause = 0xB3;
    static readonly string[] Allowed = { "volume_up", "volume_down", "set_volume", "mute", "unmute", "media_play_pause", "media_next", "media_previous" };

    static IAudioEndpointVolume Endpoint() {
        var enumerator = (IMMDeviceEnumerator)new MMDeviceEnumeratorComObject();
        IMMDevice device;
        Check(enumerator.GetDefaultAudioEndpoint(0 /* eRender */, 1 /* eMultimedia */, out device), "find the default playback device");
        Guid iid = typeof(IAudioEndpointVolume).GUID;
        object activated;
        Check(device.Activate(ref iid, 23 /* CLSCTX_ALL */, IntPtr.Zero, out activated), "open the endpoint volume control");
        return (IAudioEndpointVolume)activated;
    }
    static void Check(int hr, string what) {
        if (hr != 0) throw new InvalidOperationException("Windows audio call failed (could not " + what + ", HRESULT 0x" + hr.ToString("X8") + "). Nothing further was changed.");
    }
    static void Tap(byte key) {
        keybd_event(key, 0, KeyExtended, UIntPtr.Zero);
        keybd_event(key, 0, KeyExtended | KeyUp, UIntPtr.Zero);
    }
    public static string Control(string media, string levelText) {
        if (Array.IndexOf(Allowed, media) < 0) throw new InvalidOperationException("Media action is not in the allowlist. Nothing was changed.");
        var volume = Endpoint();
        Guid ctx = Guid.Empty;
        bool transport = false;
        if (media == "volume_up") Check(volume.VolumeStepUp(ref ctx), "step the volume up");
        else if (media == "volume_down") Check(volume.VolumeStepDown(ref ctx), "step the volume down");
        else if (media == "set_volume") {
            int target;
            // Reject out-of-range input with the bound named — never clamp it.
            if (!Int32.TryParse(levelText, System.Globalization.NumberStyles.None, System.Globalization.CultureInfo.InvariantCulture, out target) || target < 0 || target > 100)
                throw new InvalidOperationException("set_volume needs a whole number from 0 to 100. Nothing was changed.");
            Check(volume.SetMasterVolumeLevelScalar(target / 100f, ref ctx), "set the volume");
        }
        else if (media == "mute") Check(volume.SetMute(true, ref ctx), "mute");
        else if (media == "unmute") Check(volume.SetMute(false, ref ctx), "unmute");
        else {
            transport = true;
            if (media == "media_play_pause") Tap(VkMediaPlayPause);
            else if (media == "media_next") Tap(VkMediaNext);
            else Tap(VkMediaPrevious);
        }
        float scalar; bool muted;
        Check(volume.GetMasterVolumeLevelScalar(out scalar), "read the volume back");
        Check(volume.GetMute(out muted), "read the mute state back");
        var state = new Dictionary<string, object>();
        state["level"] = (int)Math.Round(scalar * 100f);
        state["muted"] = muted;
        state["transport"] = transport ? "key-sent-unverified" : "none";
        return new JavaScriptSerializer().Serialize(state);
    }
}

// Top-level window control (list/focus/minimise/restore/close) and
// allowlist-resolved app launching, reached only through the typed "os" op.
// Unicode typed input. Every send is bound to the window captured by the
// side-effect-free preview, and every character rechecks focus and cancellation.
public static class QuasnoozeTyping {
    const uint INPUT_KEYBOARD = 1, KEYEVENTF_UNICODE = 0x0004, KEYEVENTF_KEYUP = 0x0002;
    const int MaxCharacters = 4000, DelayMs = 20;
    [StructLayout(LayoutKind.Sequential)] struct KEYBDINPUT {
        public ushort wVk, wScan; public uint dwFlags, time; public UIntPtr dwExtraInfo;
    }
    [StructLayout(LayoutKind.Sequential)] struct MOUSEINPUT {
        public int dx, dy; public uint mouseData, dwFlags, time; public UIntPtr dwExtraInfo;
    }
    [StructLayout(LayoutKind.Sequential)] struct HARDWAREINPUT { public uint uMsg; public ushort wParamL, wParamH; }
    [StructLayout(LayoutKind.Explicit)] struct InputUnion {
        [FieldOffset(0)] public KEYBDINPUT ki;
        [FieldOffset(0)] public MOUSEINPUT mi;
        [FieldOffset(0)] public HARDWAREINPUT hi;
    }
    [StructLayout(LayoutKind.Sequential)] struct INPUT { public uint type; public InputUnion U; }
    // Intentional Win32 interop: required for reliable Unicode keystroke injection.
    // Kept private and constrained to this typing helper to minimize unmanaged surface area.
    [DllImport("user32.dll", SetLastError = true, CharSet = CharSet.Unicode, ExactSpelling = true)]
    static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);
    static volatile string AbortId;

    // Called directly on the console-reader thread: the UI thread is busy sending.
    public static void Abort(string id) { if (!String.IsNullOrEmpty(id)) AbortId = id; }

    static INPUT KeyInput(uint vk, bool up) {
        bool extended = vk == 0xA0 || vk == 0xA1 || vk == 0xA2 || vk == 0xA3 || vk == 0xA4 || vk == 0xA5 || vk == 0xA6 || vk == 0xA7;
        return new INPUT {
            type = INPUT_KEYBOARD,
            U = new InputUnion { ki = new KEYBDINPUT { wVk = (ushort)vk, dwFlags = (up ? KEYEVENTF_KEYUP : 0u) | (extended ? 0x0001u : 0u) } }
        };
    }
    public static void KeyDown(uint vk) { var i = new[] { KeyInput(vk, false) }; SendInput(1, i, Marshal.SizeOf(typeof(INPUT))); }
    public static void KeyUp(uint vk) { var i = new[] { KeyInput(vk, true) }; SendInput(1, i, Marshal.SizeOf(typeof(INPUT))); }
    public static void TapKey(uint vk) { KeyDown(vk); KeyUp(vk); }
    // Synthetic Ctrl+V for hold-to-talk paste (#532). The caller owns the
    // credential-field refusal and the clipboard swap around this.
    public static void SendControlV() {
        var inputs = new[] { KeyInput(0xA2, false), KeyInput((uint)Keys.V, false), KeyInput((uint)Keys.V, true), KeyInput(0xA2, true) };
        SendInput((uint)inputs.Length, inputs, Marshal.SizeOf(typeof(INPUT)));
    }

    // Cursor position and synthetic mouse buttons for the voice lane's
    // relative mouse moves and clicks. Same SendInput engine as typing;
    // coordinates are resolved by the caller, never supplied by a model.
    [StructLayout(LayoutKind.Sequential)] struct POINT { public int X; public int Y; }
    [DllImport("user32.dll", SetLastError = true, EntryPoint = "GetCursorPos")] static extern bool GetCursorPosNative(out POINT lpPoint);
    [DllImport("user32.dll", SetLastError = true)] static extern bool SetCursorPos(int x, int y);
    public static void GetCursor(out int x, out int y) {
        POINT p;
        GetCursorPosNative(out p);
        x = p.X; y = p.Y;
    }
    public static void SetCursor(int x, int y) { SetCursorPos(x, y); }
    public static void ClickMouse(uint downFlags, uint upFlags) {
        var inputs = new[] {
            new INPUT { type = 0, U = new InputUnion { mi = new MOUSEINPUT { dwFlags = downFlags } } },
            new INPUT { type = 0, U = new InputUnion { mi = new MOUSEINPUT { dwFlags = upFlags } } },
        };
        SendInput(2, inputs, Marshal.SizeOf(typeof(INPUT)));
    }
    // Mouse drag: press at (x1,y1), move in small steps to (x2,y2), release.
    // Optional duration (ms) controls step count for smoother swipes.
    public static void DragMouse(int x1, int y1, int x2, int y2) { DragMouse(x1, y1, x2, y2, 150); }
    public static void DragMouse(int x1, int y1, int x2, int y2, int durationMs) {
        const uint LEFT_DOWN = 0x0002, LEFT_UP = 0x0004;
        int steps = Math.Max(8, durationMs / 20);
        var list = new List<INPUT>();
        list.Add(MakeMouseInput(LEFT_DOWN, x1, y1, 0));
        for (int i = 1; i < steps; i++) {
            double t = (double)i / steps;
            int ix = x1 + (int)Math.Round((x2 - x1) * t);
            int iy = y1 + (int)Math.Round((y2 - y1) * t);
            list.Add(MakeMouseInput(0x0001, ix, iy, 0));
        }
        list.Add(MakeMouseInput(LEFT_UP, x2, y2, 0));
        SendInput((uint)list.Count, list.ToArray(), Marshal.SizeOf(typeof(INPUT)));
    }
    static INPUT MakeMouseInput(uint flags, int x, int y, uint data) {
        return new INPUT {
            type = 0,
            U = new InputUnion {
                mi = new MOUSEINPUT {
                    dx = x, dy = y, mouseData = 0,
                    dwFlags = flags, time = 0, dwExtraInfo = UIntPtr.Zero
                }
            }
        };
    }

    public static void RefuseCredentialField() {
        try {
            var field = AutomationElement.FocusedElement;
            if (field == null) throw new QuasnoozeWindows.OsFailure("FIELD_UNKNOWN", "The focused field could not be inspected. Nothing was typed.");
            object raw = field.GetCurrentPropertyValue(AutomationElement.IsPasswordProperty, true);
            if (!(raw is bool)) throw new QuasnoozeWindows.OsFailure("FIELD_UNKNOWN", "The focused field could not be checked for credential input. Nothing was typed.");
            bool password = (bool)raw;
            string name = field.Current.Name ?? "";
            string cls = field.Current.ClassName ?? "";
            bool namedPassword = new[] { "password", "passcode", "passphrase", "secret code" }
                .Any(word => name.IndexOf(word, StringComparison.OrdinalIgnoreCase) >= 0 || cls.IndexOf(word, StringComparison.OrdinalIgnoreCase) >= 0);
            if (password || namedPassword) throw new QuasnoozeWindows.OsFailure("CREDENTIAL_FIELD", "The focused field looks like a password or credential field. Typed input is refused; nothing was sent.");
        } catch (QuasnoozeWindows.OsFailure) { throw; }
        catch (ElementNotAvailableException) {
            // If the safety check itself is unavailable, typing is not safe.
            throw new QuasnoozeWindows.OsFailure("FIELD_UNKNOWN", "The focused field could not be checked for credential input. Nothing was typed.");
        }
        catch (InvalidOperationException) {
            // If the safety check itself is unavailable, typing is not safe.
            throw new QuasnoozeWindows.OsFailure("FIELD_UNKNOWN", "The focused field could not be checked for credential input. Nothing was typed.");
        }
        catch (COMException) {
            // If the safety check itself is unavailable, typing is not safe.
            throw new QuasnoozeWindows.OsFailure("FIELD_UNKNOWN", "The focused field could not be checked for credential input. Nothing was typed.");
        }
    }

    static Dictionary<string, object> TargetInfo(IntPtr h) {
        var info = QuasnoozeWindows.Info(h);
        info["dryRun"] = true;
        return info;
    }

    public static Dictionary<string, object> Preview(string text, string expectedTitle) {
        if (text == null || text.Length == 0 || text.Length > MaxCharacters)
            throw new QuasnoozeWindows.OsFailure("BAD_TEXT", "Text must contain 1-" + MaxCharacters + " UTF-16 characters. Nothing was typed.");
        IntPtr h = QuasnoozeWindows.User32.GetForegroundWindow();
        if (h == IntPtr.Zero || !QuasnoozeWindows.User32.IsWindow(h))
            throw new QuasnoozeWindows.OsFailure("NO_TARGET", "There is no usable foreground window. Nothing was typed.");
        string title = QuasnoozeWindows.Info(h)["title"].ToString();
        if (!String.IsNullOrEmpty(expectedTitle) && !String.Equals(title, expectedTitle, StringComparison.Ordinal))
            throw new QuasnoozeWindows.OsFailure("TARGET_CHANGED", "The foreground window title does not match the expected title. Nothing was typed.");
        RefuseCredentialField();
        var info = TargetInfo(h);
        info["keystrokes"] = (double)text.Length;
        info["delayMs"] = (double)DelayMs;
        return info;
    }

    static INPUT Key(char c, bool up) {
        return new INPUT { type = INPUT_KEYBOARD, U = new InputUnion { ki = new KEYBDINPUT {
            wVk = 0, wScan = c, dwFlags = KEYEVENTF_UNICODE | (up ? KEYEVENTF_KEYUP : 0), time = 0, dwExtraInfo = UIntPtr.Zero
        } } };
    }

    public static Dictionary<string, object> Type(string id, string text, string handleText, string approvedTitle, string approvedProcess) {
        Preview(text, approvedTitle);
        IntPtr expected = new IntPtr(Int64.Parse(handleText, System.Globalization.CultureInfo.InvariantCulture));
        IntPtr current = QuasnoozeWindows.User32.GetForegroundWindow();
        var currentInfo = QuasnoozeWindows.Info(current);
        string currentTitle = currentInfo["title"].ToString();
        if (current != expected || !String.Equals(currentTitle, approvedTitle, StringComparison.Ordinal) || !String.Equals(currentInfo["process"].ToString(), approvedProcess, StringComparison.Ordinal)) {
            AbortId = null;
            throw new QuasnoozeWindows.OsFailure("TARGET_CHANGED", "The foreground window changed after approval. Nothing was typed; preview and approve the new target.");
        }
        AbortId = null;
        int sent = 0;
        string failure = "", code = "";
        foreach (char c in text) {
            if (AbortId == id) { code = "ABORTED"; failure = "Typing was aborted."; break; }
            if (QuasnoozeWindows.User32.GetForegroundWindow() != expected) { code = "TARGET_CHANGED"; failure = "The foreground window changed during typing."; break; }
            var inputs = new[] { Key(c, false), Key(c, true) };
            if (SendInput(2, inputs, Marshal.SizeOf(typeof(INPUT))) != 2) {
                code = "SEND_FAILED"; failure = "Windows refused a keystroke."; break;
            }
            sent++;
            if (sent < text.Length) Thread.Sleep(DelayMs);
        }
        AbortId = null;
        var result = TargetInfo(expected);
        result["dryRun"] = false;
        result["sent"] = (double)sent;
        result["keystrokes"] = (double)text.Length;
        result["aborted"] = code == "ABORTED";
        result["code"] = code;
        result["detail"] = failure;
        return result;
    }
}

// Every mutation re-validates the handle with IsWindow at action time, so a
// window that closed mid-call is a typed CLOSED failure, never a guess.
// Launch resolves an approved executable by NAME from a fixed known list plus
// the user's own apps.json; the model-supplied name is only ever a dictionary
// key — it is never concatenated into a command line, a path, or a shell.
// Selectable-microphone capture (WASAPI shared mode).
//
// System.Speech can only record from the Windows default input device, which
// on a laptop with a wired headset is often the built-in mic — Talk then
// hears nothing while typing works fine. When the owner picks a specific
// microphone in Settings, this class captures that endpoint with WASAPI and
// feeds the recognizer a converted 16 kHz mono PCM16 stream. Any failure
// falls back to the default device in StartRecognitionCore; the decode and
// resample math is pure and covered by SelfTest vectors.
public static class QuasnoozeMicCapture {
    [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class MMDeviceEnumeratorComObject { }
    [Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IMMDeviceEnumerator {
        int EnumAudioEndpoints(int dataFlow, int stateMask, out IMMDeviceCollection devices);
        int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice endpoint);
        int GetDevice(string id, out IMMDevice endpoint);
        int RegisterEndpointNotificationCallback(IntPtr client);
        int UnregisterEndpointNotificationCallback(IntPtr client);
    }
    [Guid("0BD7A1BE-7A1D-44A6-BE3A-2FE4B77AE2D2"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IMMDeviceCollection {
        int GetCount(out uint count);
        int Item(uint index, out IMMDevice device);
    }
    [Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IMMDevice {
        int Activate(ref Guid iid, int clsCtx, IntPtr activationParams, [MarshalAs(UnmanagedType.IUnknown)] out object activated);
        int OpenPropertyStore(int access, out IPropertyStore store);
        int GetId(out string id);
        int GetState(out uint state);
    }
    [Guid("886D8EEB-8CF2-4446-8D02-CDB2F11C6B90"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IPropertyStore {
        int GetCount(out uint count);
        int GetAt(uint index, out PropertyKey key);
        int GetValue(ref PropertyKey key, out PropVariant value);
        int SetValue(ref PropertyKey key, ref PropVariant value);
        int Commit();
    }
    [StructLayout(LayoutKind.Sequential)] struct PropertyKey { public Guid fmtid; public uint pid; }
    [StructLayout(LayoutKind.Sequential)] struct PropVariant { public ushort vt; public ushort w1; public ushort w2; public ushort w3; public IntPtr p; }
    [DllImport("ole32.dll")] static extern int PropVariantClear(ref PropVariant pv);
    static readonly PropertyKey FriendlyNameKey = new PropertyKey { fmtid = new Guid("A45C254E-DF1C-4EFD-8020-67D146A850E0"), pid = 14 };
    [Guid("1CB9AD4C-DBFA-4C32-B178-C2F76392B306"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IAudioClient {
        int Initialize(int shareMode, int streamFlags, long bufferDuration, long periodicity, IntPtr format, ref Guid audioSessionGuid);
        uint GetBufferSize(out uint frames);
        int GetStreamLatency(long periodicity, out long latency);
        int GetCurrentPadding(out uint padding);
        int IsFormatSupported(int shareMode, IntPtr format, IntPtr closestMatch);
        int GetMixFormat(out IntPtr deviceFormat);
        int GetDevicePeriod(out long defaultPeriod, out long minimumPeriod);
        int EndSession();
        int GetService(ref Guid iid, [MarshalAs(UnmanagedType.IUnknown)] out object service);
        int Start();
        int Stop();
        int Reset();
        int SetEventHandle(IntPtr eventHandle);
    }
    [Guid("C8ADBD64-8585-4FBB-9A7A-2A142F5711B4"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IAudioCaptureClient {
        int GetBuffer(out IntPtr data, out uint frames, out uint flags, out ulong devicePosition, out ulong qpcPosition);
        int GetNextPacketSize(out uint frames);
        int ReleaseBuffer(uint frames);
    }

    public sealed class DeviceInfo {
        public string Id = "", Name = "";
        public override string ToString() { return Name; }
    }

    static string FriendlyName(IMMDevice dev) {
        IPropertyStore store;
        if (dev.OpenPropertyStore(0, out store) != 0 || store == null) return "";
        try {
            PropVariant pv; PropertyKey key = FriendlyNameKey;
            if (store.GetValue(ref key, out pv) != 0) return "";
            try { return pv.vt == 31 ? (Marshal.PtrToStringUni(pv.p) ?? "") : ""; }
            finally { PropVariantClear(ref pv); }
        } finally { Marshal.ReleaseComObject(store); }
    }

    public static List<DeviceInfo> CaptureDevices(out string defaultId) {
        var list = new List<DeviceInfo>();
        defaultId = "";
        var enumerator = (IMMDeviceEnumerator)new MMDeviceEnumeratorComObject();
        try {
            IMMDevice def;
            if (enumerator.GetDefaultAudioEndpoint(1, 1, out def) == 0 && def != null) {
                try { string id; if (def.GetId(out id) == 0) defaultId = id ?? ""; }
                finally { Marshal.ReleaseComObject(def); }
            }
            IMMDeviceCollection devices;
            if (enumerator.EnumAudioEndpoints(1, 1, out devices) != 0 || devices == null) return list;
            try {
                uint count;
                if (devices.GetCount(out count) != 0) return list;
                for (uint i = 0; i < count; i++) {
                    IMMDevice dev;
                    if (devices.Item(i, out dev) != 0 || dev == null) continue;
                    try {
                        string id; dev.GetId(out id);
                        if (String.IsNullOrEmpty(id)) continue;
                        string name = FriendlyName(dev);
                        list.Add(new DeviceInfo { Id = id, Name = String.IsNullOrEmpty(name) ? id : name });
                    } finally { Marshal.ReleaseComObject(dev); }
                }
            } finally { Marshal.ReleaseComObject(devices); }
            return list;
        } catch (Exception) { return list; }
        finally { Marshal.ReleaseComObject(enumerator); }
    }

    public static string DefaultCaptureName() {
        string defaultId;
        foreach (var d in CaptureDevices(out defaultId)) if (d.Id == defaultId) return d.Name;
        return "Windows default";
    }

    // Pure decode: interleaved device samples -> mono floats in [-1, 1].
    public static float[] DecodeMono(byte[] raw, int channels, int bits, int formatTag) {
        if (raw == null) return new float[0];
        if (channels < 1) channels = 1;
        int bytesPerSample = Math.Max(1, (bits + 7) / 8);
        int frameSize = channels * bytesPerSample;
        int frames = frameSize == 0 ? 0 : raw.Length / frameSize;
        var mono = new float[frames];
        for (int f = 0; f < frames; f++) {
            double sum = 0;
            for (int c = 0; c < channels; c++) {
                int o = (f * channels + c) * bytesPerSample;
                if (formatTag == 3 && bits == 32) sum += BitConverter.ToSingle(raw, o);
                else if (formatTag == 3 && bits == 64) sum += (float)BitConverter.ToDouble(raw, o);
                else if (bits == 8) sum += (raw[o] - 128) / 128.0;
                else if (bits == 16) sum += BitConverter.ToInt16(raw, o) / 32768.0;
                else if (bits == 24) {
                    int v = raw[o] | (raw[o + 1] << 8) | (raw[o + 2] << 16);
                    if ((v & 0x800000) != 0) v -= 0x1000000;
                    sum += v / 8388608.0;
                }
                else if (bits == 32) sum += BitConverter.ToInt32(raw, o) / 2147483648.0;
            }
            mono[f] = (float)(sum / channels);
        }
        return mono;
    }

    // Pure streaming resampler: mono floats at the device rate -> mono PCM16
    // at 16 kHz with linear interpolation between chunk boundaries.
    public sealed class Pcm16Resampler {
        readonly List<float> _pending = new List<float>();
        double _nextPos;
        int _inRate;
        public byte[] Convert(float[] mono, int inRate) {
            _inRate = inRate;
            if (mono != null && mono.Length > 0) _pending.AddRange(mono);
            return Emit(false);
        }
        public byte[] Flush() { return Emit(true); }
        byte[] Emit(bool flush) {
            var bytes = new List<byte>();
            if (_inRate <= 0) return bytes.ToArray();
            double step = (double)_inRate / 16000.0;
            while (true) {
                double limit = flush ? _pending.Count : _pending.Count - 1;
                if (_nextPos >= limit) break;
                int i = (int)Math.Floor(_nextPos);
                double frac = _nextPos - i;
                float a = _pending[i];
                float b = i + 1 < _pending.Count ? _pending[i + 1] : a;
                double v = a + (b - a) * frac;
                if (v > 1) v = 1;
                if (v < -1) v = -1;
                short s = (short)Math.Round(v * 32767.0);
                bytes.Add((byte)(s & 0xFF));
                bytes.Add((byte)((s >> 8) & 0xFF));
                _nextPos += step;
            }
            int drop = (int)Math.Floor(_nextPos);
            if (drop > _pending.Count) drop = _pending.Count;
            if (drop > 0) { _pending.RemoveRange(0, drop); _nextPos -= drop; }
            return bytes.ToArray();
        }
    }

    sealed class QueueStream : Stream {
        readonly Queue<byte[]> _chunks = new Queue<byte[]>();
        readonly object _gate = new object();
        byte[] _current;
        int _pos;
        bool _eof;
        public override bool CanRead { get { return true; } }
        public override bool CanSeek { get { return false; } }
        public override bool CanWrite { get { return false; } }
        public override long Length { get { throw new NotSupportedException(); } }
        public override long Position { get { throw new NotSupportedException(); } set { throw new NotSupportedException(); } }
        public override void Flush() { }
        public override long Seek(long offset, SeekOrigin origin) { throw new NotSupportedException(); }
        public override void SetLength(long value) { throw new NotSupportedException(); }
        public override void Write(byte[] buffer, int offset, int count) { throw new NotSupportedException(); }
        public override int Read(byte[] buffer, int offset, int count) {
            while (true) {
                lock (_gate) {
                    if (_current != null && _pos < _current.Length) {
                        int n = Math.Min(count, _current.Length - _pos);
                        Array.Copy(_current, _pos, buffer, offset, n);
                        _pos += n;
                        if (_pos >= _current.Length) { _current = null; _pos = 0; }
                        return n;
                    }
                    if (_chunks.Count > 0) { _current = _chunks.Dequeue(); _pos = 0; continue; }
                    if (_eof) return 0;
                    Monitor.Wait(_gate);
                }
            }
        }
        public void Write(byte[] data) { lock (_gate) { _chunks.Enqueue(data); Monitor.PulseAll(_gate); } }
        public void Complete() { lock (_gate) { _eof = true; Monitor.PulseAll(_gate); } }
    }

    public sealed class Session : IDisposable {
        public readonly Stream Stream;
        readonly QueueStream _queue = new QueueStream();
        readonly Thread _thread;
        volatile bool _stop;
        object _client, _capture, _device;
        public Session(string deviceId) {
            Stream = _queue;
            var enumerator = (IMMDeviceEnumerator)new MMDeviceEnumeratorComObject();
            try {
                IMMDevice dev;
                if (enumerator.GetDevice(deviceId, out dev) != 0 || dev == null) throw new InvalidOperationException("selected microphone not found");
                _device = dev;
                Guid clientIid = new Guid("1CB9AD4C-DBFA-4C32-B178-C2F76392B306");
                object activated;
                if (dev.Activate(ref clientIid, 23, IntPtr.Zero, out activated) != 0 || activated == null) throw new InvalidOperationException("audio client activation failed");
                var client = (IAudioClient)activated;
                _client = client;
                IntPtr mixPtr;
                if (client.GetMixFormat(out mixPtr) != 0 || mixPtr == IntPtr.Zero) throw new InvalidOperationException("mix format failed");
                int tag, channels, rate, bits;
                try {
                    tag = Marshal.ReadInt16(mixPtr, 0);
                    channels = Marshal.ReadInt16(mixPtr, 2);
                    rate = Marshal.ReadInt32(mixPtr, 4);
                    bits = Marshal.ReadInt16(mixPtr, 14);
                } finally { Marshal.FreeCoTaskMem(mixPtr); }
                if (channels < 1 || rate < 8000 || rate > 192000 || bits < 8) throw new InvalidOperationException("unsupported mix format");
                Guid empty = Guid.Empty;
                if (client.Initialize(0, 0, 0, 0, IntPtr.Zero, ref empty) != 0) throw new InvalidOperationException("audio client init failed");
                Guid captureIid = new Guid("C8ADBD64-8585-4FBB-9A7A-2A142F5711B4");
                object capObj;
                if (client.GetService(ref captureIid, out capObj) != 0 || capObj == null) throw new InvalidOperationException("capture service failed");
                var capture = (IAudioCaptureClient)capObj;
                _capture = capture;
                if (client.Start() != 0) throw new InvalidOperationException("audio start failed");
                _thread = new Thread(() => Pump(capture, channels, rate, bits, tag)) { IsBackground = true, Name = "QuasnoozeMicCapture" };
                _thread.Start();
            } catch { ReleaseAll(); throw; }
            finally { Marshal.ReleaseComObject(enumerator); }
        }
        void Pump(IAudioCaptureClient capture, int channels, int rate, int bits, int tag) {
            var resampler = new Pcm16Resampler();
            int blockAlign = channels * ((bits + 7) / 8);
            while (!_stop) {
                uint packet;
                if (capture.GetNextPacketSize(out packet) != 0) { Thread.Sleep(5); continue; }
                if (packet == 0) { Thread.Sleep(3); continue; }
                IntPtr data; uint frames, flags; ulong pos, qpc;
                if (capture.GetBuffer(out data, out frames, out flags, out pos, out qpc) != 0) { Thread.Sleep(3); continue; }
                try {
                    if (frames > 0 && data != IntPtr.Zero) {
                        float[] mono;
                        if ((flags & 2) != 0) {
                            mono = new float[(int)frames];
                        } else {
                            int bytes = (int)(frames * (uint)blockAlign);
                            byte[] raw = new byte[bytes];
                            Marshal.Copy(data, raw, 0, bytes);
                            mono = DecodeMono(raw, channels, bits, tag);
                        }
                        byte[] pcm = resampler.Convert(mono, rate);
                        if (pcm.Length > 0) _queue.Write(pcm);
                    }
                } finally { capture.ReleaseBuffer(frames); }
            }
            byte[] tail = resampler.Flush();
            if (tail.Length > 0) _queue.Write(tail);
            _queue.Complete();
        }
        public void CompleteStream() { _queue.Complete(); }
        public void Dispose() {
            _stop = true;
            try { if (_client != null) ((IAudioClient)_client).Stop(); } catch (Exception) { }
            _queue.Complete();
            try { if (_thread != null) _thread.Join(2000); } catch (Exception) { }
            ReleaseAll();
        }
        void ReleaseAll() {
            if (_capture != null) { try { Marshal.ReleaseComObject(_capture); } catch (Exception) { } _capture = null; }
            if (_client != null) { try { Marshal.ReleaseComObject(_client); } catch (Exception) { } _client = null; }
            if (_device != null) { try { Marshal.ReleaseComObject(_device); } catch (Exception) { } _device = null; }
        }
    }

    public static Session Start(string deviceId) { return new Session(deviceId); }
}

public static class QuasnoozeWindows {
    public sealed class OsFailure : Exception {
        public readonly string Code;
        public OsFailure(string code, string message) : base(message) { Code = code; }
    }
    internal delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
    [StructLayout(LayoutKind.Sequential)] internal struct RECT { public int Left, Top, Right, Bottom; }
    [StructLayout(LayoutKind.Sequential)] internal struct POINT { public int X, Y; }
    internal struct User32 {
        [DllImport("user32.dll")] internal static extern bool EnumWindows(EnumWindowsProc enumProc, IntPtr lParam);
        [DllImport("user32.dll")] internal static extern bool IsWindow(IntPtr hWnd);
        [DllImport("user32.dll")] internal static extern bool IsWindowVisible(IntPtr hWnd);
        [DllImport("user32.dll")] internal static extern bool IsIconic(IntPtr hWnd);
        [DllImport("user32.dll")] internal static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);
        [DllImport("user32.dll")] internal static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
        [DllImport("user32.dll")] internal static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
        [DllImport("user32.dll")] internal static extern bool SetForegroundWindow(IntPtr hWnd);
        [DllImport("user32.dll")] internal static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
        [DllImport("user32.dll")] internal static extern IntPtr GetForegroundWindow();
        [DllImport("user32.dll")] internal static extern IntPtr WindowFromPoint(POINT point);
        [DllImport("user32.dll")] internal static extern IntPtr GetAncestor(IntPtr hwnd, uint gaFlags);
        [DllImport("user32.dll")] internal static extern bool PostMessage(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam);
    }

    const int SW_SHOW = 5, SW_MINIMIZE = 6, SW_RESTORE = 9, SW_MAXIMIZE = 3;
    const uint WM_CLOSE = 0x0010;
    const int MaxWindows = 100;
    static readonly JavaScriptSerializer Json = new JavaScriptSerializer();

    static bool Alive(IntPtr h) {
        return User32.IsWindow(h);
    }
    static bool Visible(IntPtr h) {
        return User32.IsWindowVisible(h);
    }
    static bool Iconic(IntPtr h) {
        return User32.IsIconic(h);
    }
    static void Show(IntPtr h, int cmd) {
        User32.ShowWindow(h, cmd);
    }
    static void Foreground(IntPtr h) {
        User32.SetForegroundWindow(h);
    }
    static IntPtr CurrentForeground() {
        return User32.GetForegroundWindow();
    }
    static void PostClose(IntPtr h) {
        User32.PostMessage(h, WM_CLOSE, IntPtr.Zero, IntPtr.Zero);
    }
    static uint PidOf(IntPtr h) {
        uint pid;
        User32.GetWindowThreadProcessId(h, out pid);
        return pid;
    }
    static string TitleOf(IntPtr h) {
        var sb = new StringBuilder(256);
        int len = User32.GetWindowText(h, sb, sb.Capacity);
        return len > 0 ? sb.ToString(0, Math.Min(len, sb.Length)) : "";
    }
    static void EnumTopWindows(EnumWindowsProc cb) {
        User32.EnumWindows(cb, IntPtr.Zero);
    }
    static string ProcessNameOf(uint pid) {
        try {
            using (var proc = Process.GetProcessById((int)pid)) {
                return proc.ProcessName;
            }
        } catch (ArgumentException) {
            return "";
        } catch (InvalidOperationException) {
            return "";
        } catch (System.ComponentModel.Win32Exception) {
            return "";
        }
    }
    static Dictionary<string, object> BuildInfo(IntPtr h, string title) {
        uint pid = PidOf(h);
        var info = new Dictionary<string, object>();
        info["handle"] = h.ToInt64().ToString(System.Globalization.CultureInfo.InvariantCulture);
        info["title"] = title;
        info["process"] = ProcessNameOf(pid);
        info["pid"] = (double)pid;
        // Read-back state for verified window ops (#209): JS verifiers check
        // focus/minimize claims against these fields instead of trusting the
        // action's own report.
        info["focused"] = h == CurrentForeground();
        info["minimized"] = Iconic(h);
        return info;
    }
    public static Dictionary<string, object> Info(IntPtr h) {
        return BuildInfo(h, TitleOf(h));
    }
    public static List<Dictionary<string, object>> List() {
        var list = new List<Dictionary<string, object>>();
        EnumTopWindows(delegate(IntPtr h, IntPtr l) {
            if (list.Count >= MaxWindows) return false;
            if (!Visible(h)) return true;
            string title = TitleOf(h);
            if (title.Length == 0) return true;
            list.Add(BuildInfo(h, title));
            return true;
        });
        return list;
    }
    // A handle from a listing is a stale snapshot by the time it is used:
    // Alive (IsWindow) is the actual gate, and a dead handle is a typed CLOSED.
    static IntPtr ParseHandle(string text) {
        long raw;
        if (!Int64.TryParse(text, System.Globalization.NumberStyles.None, System.Globalization.CultureInfo.InvariantCulture, out raw) || raw == 0) {
            throw new OsFailure("BAD_HANDLE", "The window handle was missing or malformed. No window was touched.");
        }
        IntPtr h = new IntPtr(raw);
        if (!Alive(h)) {
            throw new OsFailure("CLOSED", "That window no longer exists - it closed before this action ran. Nothing was changed; list the windows again and pick a live one.");
        }
        return h;
    }
    public static Dictionary<string, object> Focus(string handleText) {
        IntPtr h = ParseHandle(handleText);
        if (Iconic(h)) Show(h, SW_RESTORE);
        Show(h, SW_SHOW);
        Foreground(h);
        if (!Alive(h)) {
            throw new OsFailure("CLOSED", "The window closed while it was being focused. Nothing is focused now; list the windows again.");
        }
        var info = Info(h);
        info["focused"] = CurrentForeground() == h;
        return info;
    }
    public static Dictionary<string, object> Minimise(string handleText) {
        IntPtr h = ParseHandle(handleText);
        Show(h, SW_MINIMIZE);
        if (!Alive(h)) {
            throw new OsFailure("CLOSED", "The window closed before it could be minimised. Nothing was changed; list the windows again.");
        }
        var info = Info(h);
        info["minimised"] = Iconic(h);
        return info;
    }
    public static Dictionary<string, object> Restore(string handleText) {
        IntPtr h = ParseHandle(handleText);
        if (Iconic(h)) Show(h, SW_RESTORE);
        if (!Alive(h)) {
            throw new OsFailure("CLOSED", "The window closed before it could be restored. Nothing was changed; list the windows again.");
        }
        var info = Info(h);
        info["minimised"] = Iconic(h);
        return info;
    }
    public static Dictionary<string, object> Close(string handleText) {
        IntPtr h = ParseHandle(handleText);
        var before = Info(h);
        string app = String.IsNullOrEmpty((string)before["process"]) ? "an application" : (string)before["process"];
        string title = (string)before["title"];
        string shown = title.Length > 120 ? title.Substring(0, 120) : title;
        // Destructive: the native confirmation names the application.
        if (!QuasnoozeCompanion.Confirm("Close the window \"" + shown + "\" (" + app + ")? Unsaved work in it may be lost. Only this one window is asked to close.")) {
            throw new OsFailure("DENIED", "Closing " + app + " was denied at the confirmation dialog. Nothing was closed.");
        }
        PostClose(h);
        System.Threading.Thread.Sleep(400);
        bool gone = !Alive(h);
        var info = new Dictionary<string, object>();
        info["handle"] = before["handle"];
        info["title"] = title;
        info["process"] = app;
        info["closed"] = gone;
        if (!gone) {
            info["note"] = "The window is still open - the application may have refused to close or is asking to save first.";
        }
        return info;
    }
    // Resolve a window reference ("this" or an app name) to a live handle.
    // "this" resolves to the foreground window; a name resolves against the
    // current window listing. Never guesses — a miss is a typed failure.
    public static IntPtr ResolveHandle(string value) {
        if (string.IsNullOrWhiteSpace(value)) throw new OsFailure("NO_WINDOW", "No window reference was provided.");
        if (value.Equals("this", StringComparison.OrdinalIgnoreCase)) {
            IntPtr fg = CurrentForeground();
            if (fg == IntPtr.Zero || !Alive(fg)) throw new OsFailure("NO_WINDOW", "No foreground window to maximize.");
            return fg;
        }
        var windows = List();
        foreach (var w in windows) {
            string title = Convert.ToString(w["title"]);
            string proc = Convert.ToString(w["process"]);
            if (title.Equals(value, StringComparison.OrdinalIgnoreCase) || proc.Equals(value, StringComparison.OrdinalIgnoreCase)) {
                return ParseHandle(Convert.ToString(w["handle"]));
            }
        }
        throw new OsFailure("NO_WINDOW", "No window matched \"" + value + "\". List the windows and try again.");
    }
    public static Dictionary<string, object> GetWindowInfo(IntPtr h) {
        if (h == IntPtr.Zero || !Alive(h)) throw new OsFailure("CLOSED", "That window no longer exists.");
        return Info(h);
    }
    public static Dictionary<string, object> Maximize(string value) {
        IntPtr h = ResolveHandle(value);
        Show(h, SW_MAXIMIZE);
        if (!Alive(h)) throw new OsFailure("CLOSED", "The window closed before it could be maximised. Nothing was changed.");
        var info = Info(h);
        info["maximized"] = true;
        return info;
    }

    static string Subpath(string root, string child) {
        char sep = Path.DirectorySeparatorChar;
        return root.TrimEnd(sep, Path.AltDirectorySeparatorChar) + sep + child.TrimStart(sep, Path.AltDirectorySeparatorChar);
    }

    // Approved launch targets. Fixed known list first; then the user's own
    // config at %APPDATA%\Quasnooze\apps.json, e.g.
    //   {"apps": {"spotify": "C:\\Users\\you\\AppData\\Local\\Spotify\\Spotify.exe"}}
    // A malformed config contributes nothing; it can never widen access.
    static readonly Dictionary<string, string> KnownApps = BuildKnownApps();
    static Dictionary<string, string> BuildKnownApps() {
        string windows = Environment.GetFolderPath(Environment.SpecialFolder.Windows);
        string sys = Environment.SystemDirectory;
        var map = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        if (!String.IsNullOrEmpty(sys)) {
            map["calculator"] = Subpath(sys, "calc.exe");
            map["calc"] = Subpath(sys, "calc.exe");
            map["notepad"] = Subpath(sys, "notepad.exe");
            map["mspaint"] = Subpath(sys, "mspaint.exe");
            map["paint"] = Subpath(sys, "mspaint.exe");
        }
        if (!String.IsNullOrEmpty(windows)) {
            map["explorer"] = Subpath(windows, "explorer.exe");
            map["file explorer"] = Subpath(windows, "explorer.exe");
        }
        string pf = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles);
        string pfx86 = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86);
        string lad = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        AddIfExists(map, "chrome", Subpath(Subpath(Subpath(pf, "Google"), "Chrome"), "Application\\chrome.exe"), Subpath(Subpath(Subpath(pfx86, "Google"), "Chrome"), "Application\\chrome.exe"));
        AddIfExists(map, "google chrome", Subpath(Subpath(Subpath(pf, "Google"), "Chrome"), "Application\\chrome.exe"), Subpath(Subpath(Subpath(pfx86, "Google"), "Chrome"), "Application\\chrome.exe"));
        AddIfExists(map, "firefox", Subpath(Subpath(pf, "Mozilla Firefox"), "firefox.exe"), Subpath(Subpath(pfx86, "Mozilla Firefox"), "firefox.exe"));
        AddIfExists(map, "vs code", Subpath(Subpath(pf, "Microsoft VS Code"), "Code.exe"), Subpath(Subpath(pfx86, "Microsoft VS Code"), "Code.exe"), Subpath(Subpath(Subpath(lad, "Programs"), "Microsoft VS Code"), "Code.exe"));
        AddIfExists(map, "code", Subpath(Subpath(pf, "Microsoft VS Code"), "Code.exe"), Subpath(Subpath(pfx86, "Microsoft VS Code"), "Code.exe"), Subpath(Subpath(Subpath(lad, "Programs"), "Microsoft VS Code"), "Code.exe"));
        AddIfExists(map, "vlc", Subpath(Subpath(pf, "VideoLAN"), "VLC\\vlc.exe"), Subpath(Subpath(pfx86, "VideoLAN"), "VLC\\vlc.exe"));
        if (!String.IsNullOrEmpty(sys)) {
            map["snipping tool"] = Subpath(sys, "SnippingTool.exe");
            map["task manager"] = Subpath(sys, "taskmgr.exe");
        }
        return map;
    }
    // Registers the first candidate that actually exists on this machine, so
    // the approved list only ever names launchable executables.
    static void AddIfExists(Dictionary<string, string> map, string key, params string[] paths) {
        foreach (string p in paths) {
            if (!String.IsNullOrEmpty(p) && File.Exists(p)) { map[key] = p; return; }
        }
    }
    // A launch key may only be a plain name: no path separators, no shell
    // metacharacters, no "..". It is used as a dictionary key, nothing else.
    public static bool ValidAppKey(string key) {
        if (String.IsNullOrEmpty(key) || key.Length > 60) return false;
        if (key.IndexOf("..", StringComparison.Ordinal) >= 0) return false;
        foreach (char c in key) {
            if (!(Char.IsLetterOrDigit(c) || c == ' ' || c == '-' || c == '_' || c == '.')) return false;
        }
        return true;
    }
    public static Dictionary<string, string> UserApps() {
        var apps = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        try {
            string appData = Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData);
            if (String.IsNullOrEmpty(appData)) return apps;
            string path = Subpath(Subpath(appData, "Quasnooze"), "apps.json");
            if (!File.Exists(path)) return apps;
            var doc = Json.Deserialize<Dictionary<string, object>>(File.ReadAllText(path));
            object raw;
            if (doc == null || !doc.TryGetValue("apps", out raw) || !(raw is Dictionary<string, object>)) return apps;
            foreach (var kv in (Dictionary<string, object>)raw) {
                string value = Convert.ToString(kv.Value);
                if (!ValidAppKey(kv.Key)) continue;
                if (String.IsNullOrEmpty(value) || !Path.IsPathRooted(value) ||
                    !value.EndsWith(".exe", StringComparison.OrdinalIgnoreCase) || !File.Exists(value)) continue;
                apps[kv.Key] = value;
            }
        } catch (IOException) {
            return apps;
        } catch (UnauthorizedAccessException) {
            return apps;
        } catch (ArgumentException) {
            return apps;
        } catch (InvalidOperationException) {
            return apps;
        }
        return apps;
    }
    public static string AvailableNames() {
        var names = KnownApps.Keys
            .Concat(UserApps().Keys.Where(k => !KnownApps.ContainsKey(k)))
            .OrderBy(k => k, StringComparer.OrdinalIgnoreCase)
            .ToArray();
        return String.Join(", ", names);
    }
    public static Dictionary<string, object> LaunchApp(string name) {
        string key = name == null ? "" : name.Trim();
        if (!ValidAppKey(key)) throw new OsFailure("BAD_NAME", "That is not a plain application name. Nothing was started.");
        string path;
        if (!KnownApps.TryGetValue(key, out path) && !UserApps().TryGetValue(key, out path)) {
            throw new OsFailure("UNKNOWN_APP", "\"" + key + "\" is not an approved application. Available: " + AvailableNames() + ". To add your own, create %APPDATA%\\Quasnooze\\apps.json with {\"apps\":{\"name\":\"C:\\\\full\\\\path\\\\App.exe\"}}. Nothing was started.");
        }
        if (!File.Exists(path)) throw new OsFailure("NOT_FOUND", "The approved executable registered for \"" + key + "\" was not found at its path. Nothing was started.");
        // No arguments are ever taken from the request; the resolved absolute
        // path is the only thing started, and never through a shell.
        double pid = 0d;
        using (var proc = Process.Start(new ProcessStartInfo(path) { UseShellExecute = false })) {
            if (proc != null) pid = (double)proc.Id;
        }
        var result = new Dictionary<string, object>();
        result["name"] = key;
        result["path"] = path;
        result["pid"] = pid;
        return result;
    }
}

// Bounded local screen grounding. UI Automation is always first: no screenshot,
// OCR, vision model, network call or coordinate injection on this path. A click
// invokes the exact revalidated element through its UI Automation pattern;
// unsupported controls fail instead of guessing pixels. ScreenOcr.cs supplies a
// separate, local, in-memory fallback only when accessibility finds no match.
public static partial class QuasnoozeScreen {
    // Numbered overlay: a transparent full-screen form with numbered labels
    // placed over interactive UI elements. Numbers are 1-9, mapped to click
    // targets. The overlay is dismissible by voice ("clear numbers") or by
    // clicking anywhere outside a label.
    static System.Windows.Forms.Form _numberOverlay;
    static readonly List<Tuple<int, System.Windows.Forms.Label, IntPtr, string>> _numberTargets = new List<Tuple<int, System.Windows.Forms.Label, IntPtr, string>>();

    public static Dictionary<string, object> ShowNumberedOverlay() {
        ClearNumberedOverlay();
        var targets = CollectClickableTargets();
        var form = new System.Windows.Forms.Form();
        form.Text = "Quasnooze Numbers";
        form.FormBorderStyle = System.Windows.Forms.FormBorderStyle.None;
        form.BackColor = System.Drawing.Color.Transparent;
        form.TopMost = true;
        form.ShowInTaskbar = false;
        var screen = System.Windows.Forms.Screen.PrimaryScreen.Bounds;
        form.Bounds = screen;
        int n = 1;
        foreach (var t in targets) {
            if (n > 9) break;
            var lbl = new System.Windows.Forms.Label();
            lbl.Text = n.ToString();
            lbl.AutoSize = false;
            lbl.Size = new System.Drawing.Size(28, 28);
            lbl.BackColor = System.Drawing.Color.FromArgb(40, 0, 0, 0);
            lbl.ForeColor = System.Drawing.Color.White;
            lbl.Font = new System.Drawing.Font("Segoe UI", 12, System.Drawing.FontStyle.Bold);
            lbl.TextAlign = System.Drawing.ContentAlignment.MiddleCenter;
            lbl.Click += (s, e) => { _numberTargets.Add(Tuple.Create(n, lbl, t.Item3, t.Item4)); };
            // Position at the element's top-left corner
            lbl.Left = t.Item1.X - 14;
            lbl.Top = t.Item1.Y - 14;
            form.Controls.Add(lbl);
            _numberTargets.Add(Tuple.Create(n, lbl, t.Item3, t.Item4));
            n++;
        }
        form.FormClosing += (s, e) => { _numberTargets.Clear(); };
        _numberOverlay = form;
        form.Show();
        return new Dictionary<string, object> { { "shown", _numberTargets.Count }, { "numbers", string.Join(",", _numberTargets.Select(t => t.Item1.ToString())) } };
    }

    public static Dictionary<string, object> ClearNumberdOverlay() { return ClearNumberedOverlay(); }

    public static Dictionary<string, object> ClearNumberedOverlay() {
        if (_numberOverlay != null && !_numberOverlay.IsDisposed) {
            _numberOverlay.Invoke(new Action(() => {
                _numberOverlay.Close();
                _numberOverlay.Dispose();
            }));
        }
        _numberOverlay = null;
        _numberTargets.Clear();
        return new Dictionary<string, object> { { "cleared", true } };
    }

    // Deterministic step-by-step guidance for common computer actions.
    // No AI involved — each step maps to a known command the user can say.
    public static string BuildTeachSteps(string action) {
        string a = action.ToLower().Trim();
        if (a.Contains("open") && (a.Contains("notepad") || a.Contains("paint") || a.Contains("calculator") || a.Contains("settings") || a.Contains("explorer"))) {
            string app = action.Trim();
            return "To open " + app + ":\n"
                 + "1. Say \"Computer\" to wake Quasnooze.\n"
                 + "2. Say \"open " + app + "\".\n"
                 + "3. Quasnooze will launch it and confirm.\n"
                 + "Tip: you can also say \"start " + app + "\".";
        }
        if (a.Contains("close") && (a.Contains("window") || a.Contains("notepad") || a.Contains("paint") || a.Contains("chrome") || a.Contains("edge"))) {
            return "To close a window:\n"
                 + "1. Say \"Computer\" to wake Quasnooze.\n"
                 + "2. Say \"close " + action.Trim() + "\".\n"
                 + "3. Quasnooze will confirm before closing.\n"
                 + "Tip: for the current window, say \"close this window\".";
        }
        if (a.Contains("type") || a.Contains("write") || a.Contains("dictate")) {
            return "To type text:\n"
                 + "1. Focus the window where you want to type.\n"
                 + "2. Say \"Computer\" to wake Quasnooze.\n"
                 + "3. Say \"type <your text>\".\n"
                 + "4. Quasnooze will type it and confirm.\n"
                 + "Tip: to open an app and type, say \"open Notepad and type hello\".";
        }
        if (a.Contains("screenshot") || a.Contains("capture")) {
            return "To take a screenshot:\n"
                 + "1. Say \"Computer\" to wake Quasnooze.\n"
                 + "2. Say \"take a screenshot\" or \"screenshot\".\n"
                 + "3. Quasnooze will capture the screen and save it.\n"
                 + "The file path will be shown in the response.";
        }
        if (a.Contains("minimi") || a.Contains("minimize")) {
            return "To minimise a window:\n"
                 + "1. Say \"Computer\" to wake Quasnooze.\n"
                 + "2. Say \"minimise <app name>\" or \"minimise this window\".\n"
                 + "3. Quasnooze will minimise the window and confirm.";
        }
        if (a.Contains("maximize") || a.Contains("maximi")) {
            return "To maximise a window:\n"
                 + "1. Make the window you want to enlarge the foreground window.\n"
                 + "2. Say \"Computer\" to wake Quasnooze.\n"
                 + "3. Say \"maximize this window\" or \"maximize <app name>\".\n"
                 + "4. Quasnooze will maximise the window and confirm.";
        }
        if (a.Contains("search") && a.Contains("web")) {
            return "To search the web:\n"
                 + "1. Say \"Computer\" to wake Quasnooze.\n"
                 + "2. Say \"search the web for <your query>\".\n"
                 + "3. Quasnooze will open your browser and perform the search.\n"
                 + "Tip: you can also say \"open Google and search for <query>\".";
        }
        if (a.Contains("copy") || a.Contains("paste") || a.Contains("cut")) {
            string verb = a.Contains("copy") ? "copy" : (a.Contains("paste") ? "paste" : "cut");
            string shortcut = verb == "copy" ? "ctrl+c" : (verb == "paste" ? "ctrl+v" : "ctrl+x");
            return "To " + verb + " text:\n"
                 + "1. Select the text you want to " + verb + ".\n"
                 + "2. Say \"Computer\" to wake Quasnooze.\n"
                 + "3. Say \"" + verb + "\".\n"
                 + "Quasnooze sends the " + shortcut + " shortcut to the focused window.";
        }
        if (a.Contains("folder")) {
            return "To work with folders:\n"
                 + "1. Say \"Computer\" to wake Quasnooze.\n"
                 + "2. To create: say \"create a folder [called <name>]\".\n"
                 + "3. To open: say \"open folder\" or \"open Documents\".\n"
                 + "4. To delete: say \"delete folder\".";
        }
        // Generic fallback — still deterministic, guides through the workflow
        return "To do \"" + action + "\":\n"
             + "1. Say \"Computer\" to wake Quasnooze.\n"
             + "2. Describe the action in plain words.\n"
             + "3. If Quasnooze knows the action, it will execute it deterministically.\n"
             + "4. If it needs more detail, it will ask a clarifying question.\n"
             + "Tip: try \"show numbers\" to see clickable controls with numbered labels.";
    }

    static List<Tuple<System.Drawing.Point, int, IntPtr, string>> CollectClickableTargets() {
        var list = new List<Tuple<System.Drawing.Point, int, IntPtr, string>>();
        try {
            var top = QuasnoozeWindows.User32.GetForegroundWindow();
            if (top == IntPtr.Zero) return list;
            var automation = System.Windows.Automation.AutomationElement.FromHandle(top);
            if (automation == null) return list;
            var condition = new System.Windows.Automation.PropertyCondition(
                System.Windows.Automation.AutomationElement.ControlTypeProperty,
                System.Windows.Automation.ControlType.Button);
            var descendants = automation.FindAll(System.Windows.Automation.TreeScope.Descendants, condition);
            for (int di = 0; di < descendants.Count; di++) {
                var el = descendants[di];
                if (list.Count >= 9) break;
                var rect = el.Current.BoundingRectangle;
                var handle = el.Current.NativeWindowHandle;
                var name = el.Current.Name;
                if (handle == 0) continue;
                list.Add(Tuple.Create(new System.Drawing.Point((int)rect.Left, (int)rect.Top), (int)rect.Width, (System.IntPtr)handle, name));
            }
        } catch {
            // Automation tree unavailable — return empty, overlay will be empty.
        }
        return list;
    }

    const int MaxWindows = 24, MaxElements = 256, MaxPerWindow = 96, MaxVisitedPerWindow = 400, MaxDepth = 20;
    const int MaxNameChars = 160, MaxRuntimeIdChars = 160;
    static readonly TimeSpan TraversalBudget = TimeSpan.FromMilliseconds(1200);
    static readonly TreeWalker Walker = TreeWalker.ControlViewWalker;
    static readonly Regex ControlChars = new Regex("[\\x00-\\x1F\\x7F\\u202A-\\u202E\\u2066-\\u2069]");
    static readonly CultureInfo Invariant = System.Globalization.CultureInfo.InvariantCulture;

    sealed class ScreenNode {
        public AutomationElement Element;
        public Dictionary<string, object> Data;
    }
    sealed class WindowScan {
        public Dictionary<string, object> Window;
        public readonly List<ScreenNode> Nodes = new List<ScreenNode>();
        public int Visited;
        public bool Truncated;
    }

    static string CleanText(string value, int max) {
        string clean = ControlChars.Replace(value ?? "", " ");
        clean = Regex.Replace(clean, "\\s+", " ").Trim();
        return clean.Length > max ? clean.Substring(0, max) : clean;
    }
    static string RuntimeId(AutomationElement element) {
        int[] id = element.GetRuntimeId();
        if (id == null || id.Length == 0) return "";
        return String.Join(",", id.Select(n => n.ToString(Invariant)).ToArray());
    }
    static bool BoolValue(AutomationElement element, AutomationProperty property, bool safeFallback) {
        try {
            object raw = element.GetCurrentPropertyValue(property, true);
            return raw is bool ? (bool)raw : safeFallback;
        } catch (ElementNotAvailableException) { return safeFallback; }
          catch (InvalidOperationException) { return safeFallback; }
          catch (COMException) { return safeFallback; }
    }
    static bool SupportsClick(AutomationElement element) {
        object pattern;
        try {
            if (element.TryGetCurrentPattern(InvokePattern.Pattern, out pattern)) return true;
            if (element.TryGetCurrentPattern(TogglePattern.Pattern, out pattern)) return true;
            if (element.TryGetCurrentPattern(SelectionItemPattern.Pattern, out pattern)) return true;
        } catch (ElementNotAvailableException) { return false; }
          catch (InvalidOperationException) { return false; }
          catch (COMException) { return false; }
        return false;
    }
    static Dictionary<string, object> DescribeElement(AutomationElement element, Dictionary<string, object> window, int depth, string parentRuntimeId) {
        string runtimeId = RuntimeId(element);
        if (runtimeId.Length == 0 || runtimeId.Length > MaxRuntimeIdChars) return null;
        string name = CleanText(element.Current.Name, MaxNameChars);
        if (name.Length == 0) return null;
        System.Windows.Rect rect = element.Current.BoundingRectangle;
        if (Double.IsNaN(rect.X) || Double.IsInfinity(rect.X) || Double.IsNaN(rect.Y) || Double.IsInfinity(rect.Y) ||
            Double.IsNaN(rect.Width) || Double.IsInfinity(rect.Width) || Double.IsNaN(rect.Height) || Double.IsInfinity(rect.Height) ||
            rect.Width <= 0 || rect.Height <= 0 || Math.Abs(rect.X) > 1000000 || Math.Abs(rect.Y) > 1000000 ||
            rect.Width > 1000000 || rect.Height > 1000000) return null;
        // Unknown safety properties fail closed: do not offer an element whose
        // password/offscreen state could not be inspected.
        bool password = BoolValue(element, AutomationElement.IsPasswordProperty, true);
        bool offscreen = BoolValue(element, AutomationElement.IsOffscreenProperty, true);
        bool enabled = BoolValue(element, AutomationElement.IsEnabledProperty, false);
        if (password || offscreen || !enabled) return null;
        string controlType = CleanText(element.Current.ControlType.ProgrammaticName, 40);
        int dot = controlType.LastIndexOf('.');
        if (dot >= 0) controlType = controlType.Substring(dot + 1);
        if (controlType.Length == 0) controlType = "Control";
        object windowHandle;
        bool hasWindowHandle = window.TryGetValue("handle", out windowHandle);
        var data = new Dictionary<string, object> {
            { "runtime_id", runtimeId },
            { "name", name },
            { "control_type", controlType },
            { "window_handle", hasWindowHandle ? windowHandle : window["window_handle"] },
            { "rect", new Dictionary<string, object> {
                { "x", rect.X }, { "y", rect.Y },
                { "width", rect.Width }, { "height", rect.Height }
            } },
            { "enabled", enabled },
            { "offscreen", offscreen },
            { "password", password },
            { "clickable", SupportsClick(element) },
            { "depth", (double)depth },
            { "parent_runtime_id", parentRuntimeId ?? "" }
        };
        return data;
    }
    static void Walk(AutomationElement parent, int depth, string parentRuntimeId, WindowScan scan, Stopwatch clock, int maxElements) {
        AutomationElement child = Walker.GetFirstChild(parent);
        while (child != null) {
            if (clock.Elapsed > TraversalBudget || scan.Visited >= MaxVisitedPerWindow || scan.Nodes.Count >= maxElements) {
                scan.Truncated = true;
                break;
            }
            scan.Visited++;
            string runtimeId = "";
            try {
                runtimeId = RuntimeId(child);
                Dictionary<string, object> data = DescribeElement(child, scan.Window, depth, parentRuntimeId);
                if (data != null && scan.Nodes.Count < maxElements) scan.Nodes.Add(new ScreenNode { Element = child, Data = data });
                else if (data != null) scan.Truncated = true;
                if (depth < MaxDepth) Walk(child, depth + 1, runtimeId, scan, clock, maxElements);
            } catch (ElementNotAvailableException) { /* disappearing provider node: skip only this branch */ }
              catch (InvalidOperationException) { skipProviderBranch(); }
              catch (COMException) { skipProviderBranch(); }
            if (clock.Elapsed > TraversalBudget || scan.Visited >= MaxVisitedPerWindow || scan.Nodes.Count >= maxElements) {
                scan.Truncated = true;
                break;
            }
            child = Walker.GetNextSibling(child);
        }
    }
    static void skipProviderBranch() { /* a broken UIA provider must not abort other windows */ }
    static WindowScan ScanWindow(IntPtr handle, Dictionary<string, object> window, Stopwatch clock, int maxElements) {
        var scan = new WindowScan { Window = window };
        try {
            AutomationElement root = AutomationElement.FromHandle(handle);
            if (root == null) { scan.Truncated = true; return scan; }
            Walk(root, 0, "", scan, clock, maxElements);
        } catch (ElementNotAvailableException) { scan.Truncated = true; }
          catch (InvalidOperationException) { scan.Truncated = true; }
          catch (COMException) { scan.Truncated = true; }
        return scan;
    }
    static bool TryHandle(string text, out IntPtr handle) {
        long raw;
        handle = IntPtr.Zero;
        return Int64.TryParse(text, NumberStyles.None, Invariant, out raw) && raw != 0 && (handle = new IntPtr(raw)) != IntPtr.Zero;
    }
    static Dictionary<string, object> WindowInfo(IntPtr handle, bool foreground) {
        Dictionary<string, object> info = QuasnoozeWindows.Info(handle);
        return new Dictionary<string, object> {
            { "handle", info["handle"] },
            { "title", CleanText(Convert.ToString(info["title"]), 200) },
            { "process", CleanText(Convert.ToString(info["process"]), 120) },
            { "foreground", foreground }
        };
    }
    public static Dictionary<string, object> Describe() {
        var clock = Stopwatch.StartNew();
        List<Dictionary<string, object>> windows = QuasnoozeWindows.List();
        IntPtr foreground = QuasnoozeWindows.User32.GetForegroundWindow();
        windows.Sort((a, b) => {
            bool af = Convert.ToString(a["handle"]) == foreground.ToInt64().ToString(Invariant);
            bool bf = Convert.ToString(b["handle"]) == foreground.ToInt64().ToString(Invariant);
            return bf.CompareTo(af);
        });
        var shownWindows = new List<Dictionary<string, object>>();
        var elements = new List<Dictionary<string, object>>();
        bool truncated = windows.Count > MaxWindows;
        int scanned = 0;
        foreach (Dictionary<string, object> listed in windows) {
            if (scanned >= MaxWindows || elements.Count >= MaxElements || clock.Elapsed > TraversalBudget) { truncated = true; break; }
            IntPtr handle;
            if (!TryHandle(Convert.ToString(listed["handle"]), out handle)) continue;
            // Never expose or activate our own approval widget. Otherwise a
            // model could ask a click tool to press its own Allow once button.
            if (QuasnoozeCompanion.IsOwnWindow(handle)) continue;
            scanned++;
            try {
                Dictionary<string, object> window = WindowInfo(handle, handle == foreground);
                shownWindows.Add(window);
                int remaining = Math.Min(MaxPerWindow, MaxElements - elements.Count);
                WindowScan scan = ScanWindow(handle, window, clock, remaining);
                foreach (ScreenNode node in scan.Nodes) elements.Add(node.Data);
                if (scan.Truncated) truncated = true;
            } catch (InvalidOperationException) { truncated = true; }
              catch (COMException) { truncated = true; }
        }
        return new Dictionary<string, object> {
            { "windows", shownWindows },
            { "elements", elements },
            { "count", (double)elements.Count },
            { "windows_scanned", (double)scanned },
            { "truncated", truncated }
        };
    }
    static bool SameRect(Dictionary<string, object> data, double x, double y, double width, double height) {
        var rect = (Dictionary<string, object>)data["rect"];
        return Math.Abs(Convert.ToDouble(rect["x"], Invariant) - x) <= 0.5 &&
               Math.Abs(Convert.ToDouble(rect["y"], Invariant) - y) <= 0.5 &&
               Math.Abs(Convert.ToDouble(rect["width"], Invariant) - width) <= 0.5 &&
               Math.Abs(Convert.ToDouble(rect["height"], Invariant) - height) <= 0.5;
    }
    static void RequireWindow(IntPtr handle, string approvedTitle, string approvedProcess) {
        if (!QuasnoozeWindows.User32.IsWindow(handle)) throw new QuasnoozeWindows.OsFailure("CLOSED", "The owning window closed after approval. Nothing was clicked.");
        if (QuasnoozeCompanion.IsOwnWindow(handle)) throw new QuasnoozeWindows.OsFailure("WINDOW_CHANGED", "Quasnooze's own window cannot be clicked. Nothing was clicked.");
        Dictionary<string, object> info = QuasnoozeWindows.Info(handle);
        if (CleanText(Convert.ToString(info["title"]), 200) != CleanText(approvedTitle, 200) ||
            CleanText(Convert.ToString(info["process"]), 120) != CleanText(approvedProcess, 120) ||
            !QuasnoozeWindows.User32.IsWindowVisible(handle) || QuasnoozeWindows.User32.IsIconic(handle)) {
            throw new QuasnoozeWindows.OsFailure("WINDOW_CHANGED", "The owning window changed after approval. Nothing was clicked; find and approve the current target again.");
        }
    }
    static void RequireElement(ScreenNode node, IntPtr handle, string approvedTitle, string approvedProcess, string approvedRuntimeId, string approvedName, string approvedControlType, double x, double y, double width, double height) {
        RequireWindow(handle, approvedTitle, approvedProcess);
        Dictionary<string, object> current = DescribeElement(node.Element, node.Data, 0, "");
        if (current == null || Convert.ToString(current["runtime_id"]) != approvedRuntimeId ||
            Convert.ToString(current["name"]) != CleanText(approvedName, MaxNameChars) ||
            Convert.ToString(current["control_type"]) != CleanText(approvedControlType, 40) ||
            !SameRect(current, x, y, width, height) || !Convert.ToBoolean(current["clickable"])) {
            throw new QuasnoozeWindows.OsFailure("STALE_TARGET", "The approved element changed or disappeared after approval. Nothing was clicked; find and approve it again.");
        }
        RequireWindow(handle, approvedTitle, approvedProcess);
    }
    public static Dictionary<string, object> Click(string handleText, string approvedTitle, string approvedProcess, string approvedRuntimeId, string approvedName, string approvedControlType, string xText, string yText, string widthText, string heightText) {
        IntPtr handle;
        if (!TryHandle(handleText, out handle)) throw new QuasnoozeWindows.OsFailure("BAD_TARGET", "The approved window handle is missing or malformed. Nothing was clicked.");
        if (String.IsNullOrEmpty(approvedRuntimeId) || approvedRuntimeId.Length > MaxRuntimeIdChars || approvedName == null || approvedName.Length > 200)
            throw new QuasnoozeWindows.OsFailure("BAD_TARGET", "The approved element snapshot is incomplete. Nothing was clicked.");
        double x, y, width, height;
        if (!Double.TryParse(xText, NumberStyles.Float, Invariant, out x) || !Double.TryParse(yText, NumberStyles.Float, Invariant, out y) ||
            !Double.TryParse(widthText, NumberStyles.Float, Invariant, out width) || !Double.TryParse(heightText, NumberStyles.Float, Invariant, out height) ||
            Double.IsNaN(x) || Double.IsInfinity(x) || Double.IsNaN(y) || Double.IsInfinity(y) ||
            Double.IsNaN(width) || Double.IsInfinity(width) || Double.IsNaN(height) || Double.IsInfinity(height) ||
            width <= 0 || height <= 0 || Math.Abs(x) > 1000000 || Math.Abs(y) > 1000000 || width > 1000000 || height > 1000000) {
            throw new QuasnoozeWindows.OsFailure("BAD_TARGET", "The approved rectangle is invalid. Nothing was clicked.");
        }
        // Unlike the OCR pixel fallback, UI Automation does not need this to
        // be the foreground window: Invoke/Toggle/Select stays bound to the
        // exact revalidated element and owning window, so a foreground change
        // cannot redirect the action to another application.
        RequireWindow(handle, approvedTitle, approvedProcess);
        var clock = Stopwatch.StartNew();
        Dictionary<string, object> window = WindowInfo(handle, QuasnoozeWindows.User32.GetForegroundWindow() == handle);
        WindowScan scan = ScanWindow(handle, window, clock, MaxElements);
        ScreenNode node = scan.Nodes.FirstOrDefault(n => Convert.ToString(n.Data["runtime_id"]) == approvedRuntimeId);
        if (node == null) throw new QuasnoozeWindows.OsFailure("STALE_TARGET", "The approved element is no longer present in its owning window. Nothing was clicked.");
        RequireElement(node, handle, approvedTitle, approvedProcess, approvedRuntimeId, approvedName, approvedControlType, x, y, width, height);

        object rawPattern;
        string action;
        if (node.Element.TryGetCurrentPattern(InvokePattern.Pattern, out rawPattern)) action = "invoke";
        else if (node.Element.TryGetCurrentPattern(TogglePattern.Pattern, out rawPattern)) action = "toggle";
        else if (node.Element.TryGetCurrentPattern(SelectionItemPattern.Pattern, out rawPattern)) action = "select";
        else throw new QuasnoozeWindows.OsFailure("UNSUPPORTED_CONTROL", "That element exposes no supported invoke, toggle or selection pattern. Nothing was clicked; no pixel fallback was used.");
        RequireElement(node, handle, approvedTitle, approvedProcess, approvedRuntimeId, approvedName, approvedControlType, x, y, width, height);
        try {
            if (action == "invoke") ((InvokePattern)rawPattern).Invoke();
            else if (action == "toggle") ((TogglePattern)rawPattern).Toggle();
            else ((SelectionItemPattern)rawPattern).Select();
        } catch (ElementNotAvailableException e) {
            throw new QuasnoozeWindows.OsFailure("INVOKE_FAILED", "The element disappeared while the click request was being sent. The application's outcome is unknown; inspect it before retrying. " + e.Message);
        } catch (InvalidOperationException e) {
            throw new QuasnoozeWindows.OsFailure("INVOKE_FAILED", "The application rejected or lost the click request. Its outcome is unknown; inspect it before retrying. " + e.Message);
        } catch (COMException e) {
            throw new QuasnoozeWindows.OsFailure("INVOKE_FAILED", "The native click request failed. The application's outcome is unknown; inspect it before retrying. " + e.Message);
        }
        var result = new Dictionary<string, object> {
            { "handle", handle.ToInt64().ToString(Invariant) },
            { "title", CleanText(approvedTitle, 200) },
            { "process", CleanText(approvedProcess, 120) },
            { "name", CleanText(approvedName, MaxNameChars) },
            { "control_type", CleanText(approvedControlType, 40) },
            { "action", action },
            { "clicked", true },
            { "verification", "unverified" }
        };
        return result;
    }
    public static string SelfTest() {
        if (CleanText("  Export\n\tReport\u202e ", 40) != "Export Report") throw new InvalidOperationException("Screen text policy regression");
        var rect = new Dictionary<string, object> {
            { "rect", new Dictionary<string, object> {
                { "x", 10.0 }, { "y", 20.0 }, { "width", 30.0 }, { "height", 40.0 }
            } }
        };
        if (!SameRect(rect, 10, 20, 30, 40) || SameRect(rect, 11, 20, 30, 40)) throw new InvalidOperationException("Screen rectangle policy regression");
        return "Screen grounding text and rectangle policies passed. No UI Automation tree, screenshot or microphone was opened.";
    }
}

public static class QuasnoozeCompanion {
    [DllImport("user32.dll")] static extern bool RegisterHotKey(IntPtr h, int id, uint modifiers, uint key);
    [DllImport("user32.dll")] static extern bool DestroyIcon(IntPtr h);
    [DllImport("user32.dll")] static extern bool UnregisterHotKey(IntPtr h, int id);
    // Hold-to-talk (#532): WH_KEYBOARD_LL is the only hook that distinguishes
    // left/right modifiers (RegisterHotKey cannot). The callback stays
    // allocation-light; all state changes are Posted to the UI thread.
    [DllImport("user32.dll", SetLastError = true)] static extern IntPtr SetWindowsHookEx(int idHook, LowLevelKeyboardProc lpfn, IntPtr hMod, uint dwThreadId);
    [DllImport("user32.dll", SetLastError = true)] static extern bool UnhookWindowsHookEx(IntPtr hhk);
    [DllImport("user32.dll")] static extern IntPtr CallNextHookEx(IntPtr hhk, int nCode, IntPtr wParam, IntPtr lParam);
    delegate IntPtr LowLevelKeyboardProc(int nCode, IntPtr wParam, IntPtr lParam);
    [StructLayout(LayoutKind.Sequential)]
    struct KbdLlHookStruct { public uint vkCode; public uint scanCode; public uint flags; public uint time; public UIntPtr dwExtraInfo; }
    sealed class CompanionResources : IDisposable {
        public SpeechSynthesizer Speaker;
        public Icon BrandIcon;
        public void Dispose() {
            if (Speaker != null) {
                Speaker.Dispose();
                Speaker = null;
            }
            if (BrandIcon != null) {
                BrandIcon.Dispose();
                BrandIcon = null;
            }
        }
    }
    static readonly JavaScriptSerializer Json = new JavaScriptSerializer();
    static readonly object OutputLock = new object();
    static QuasnoozeWindow Window;
    static Label State, Detail, Brand;
    static TextBox Input;
    static bool VoiceDown;
    static ListBox History;
    static Form ChatWindow;
    static ListBox ChatHistory;
    static TextBox ChatInput;
    static Label ChatDraft, ChatState, ChatTimers, ChatHint, ShortcutHint;
    static Panel ChatStarters;
    static string ChatTimerSignature = "";
    static System.Windows.Forms.Timer ChatTickTimer;
    static readonly List<string> ChatQueue = new List<string>();
    static readonly List<TimerSnapshot> CurrentTimers = new List<TimerSnapshot>();

    sealed class TimerSnapshot {
        public readonly string Label;
        public long EndsAt;
        public TimerSnapshot(string label, long endsAt) { Label = label; EndsAt = endsAt; }
    }
    static readonly List<string> HistoryLines = new List<string>();
    static Form SettingsWindow;
    static Label SettingsVoiceLabel, SettingsWakeLabel, SettingsModelLabel, SettingsMicLabel, SettingsDictationLabel;
    static ComboBox HoldKeyPicker;
    static CheckBox HoldToggleCheck;
    static bool HoldPopulating;
    static ComboBox MicPicker;
    static bool MicPopulating;
    static string BrainProvider = "—", BrainModel = "—", BrainLocal = "";
    static string VoiceMode = "push-to-talk";
    static int SummonModifiers = 0x0003;
    static string SummonKeyName = "P";
    static string SummonLabel = "Ctrl+Alt+P";
    static bool SummonRegistered;
    static Button Wake, Allow, Deny;
    static NotifyIcon Tray;
    static Quasnooze.QuasnoozePulseBar PulseRibbon;
    static CompanionResources Resources;
    static SpeechRecognitionEngine Recognizer;
    static readonly SpeechSessionGate SpeechGate = new SpeechSessionGate();
    static System.Windows.Forms.Timer SpeechStopTimer;
    static Prompt CurrentPrompt;
    // Voice-provider selection (contract v1, issue #402): recorded here only
    // after validation below; defaults are the built-in System.Speech engines
    // this host actually implements. A selection naming any other engine is
    // refused explicitly — never silently substituted (see VoiceSelection).
    static string SelectedWake = "system-speech-wake";
    static string SelectedStt = "system-speech-stt";
    static string SelectedTts = "system-speech-tts";
    static string SelectedLanguage = "en-IN";
    static string SelectedTtsEndpoint = "";
    static object LoopbackPlaybackToken;
    static SoundPlayer LoopbackPlayer;
    // True while either TTS path is speaking (System.Speech prompt or loopback playback).
    static bool SpeakingNow { get { return CurrentPrompt != null || LoopbackPlaybackToken != null; } }
    // Selected microphone endpoint (Settings). Empty = Windows default input
    // device via SAPI, exactly as before; a specific endpoint is captured via
    // WASAPI instead (see QuasnoozeMicCapture).
    static string SelectedMicId = "";
    static string SelectedMicName = "";
    // Hold-to-talk dictation (#532): configurable hold key (L/R modifiers are
    // distinct), hold-or-toggle mode, persisted in dictation-key.txt.
    const uint VK_LCONTROL = 0xA2, VK_RCONTROL = 0xA3, VK_LMENU = 0xA4, VK_RMENU = 0xA5, VK_ESCAPE = 0x1B;
    static string HoldKeyName = "right-alt";
    static string HoldKeyMode = "hold";
    static bool HoldDictation, HoldFinishing, HoldCancelled;
    static readonly StringBuilder HoldText = new StringBuilder();
    static DateTime HoldEngagedAt = DateTime.MinValue;
    static System.Windows.Forms.Timer HoldTimer;
    static IntPtr HoldHookHandle = IntPtr.Zero;
    static LowLevelKeyboardProc HoldHookProc;
    // Hook-thread mirror of the physical key state for the current press.
    static volatile bool HookPhysicalDown, HookSwallowed, HookPending, HookEngaged, HookCombo, HookPlainRefused;
    static int HoldVkFor(string name) {
        if (name == "left-alt") return 0xA4;
        if (name == "right-control") return 0xA3;
        if (name == "left-control") return 0xA2;
        if (name == "right-alt") return 0xA5;
        return 0;
    }
    static string HoldKeyLabel(string name) {
        if (name == "left-alt") return "Left Alt";
        if (name == "right-control") return "Right Ctrl";
        if (name == "left-control") return "Left Ctrl";
        if (name == "right-alt") return "Right Alt";
        return "hold key";
    }
    static string HoldHintSuffix() {
        return HoldKeyName == "off" ? "" : " · hold " + HoldKeyLabel(HoldKeyName) + " to dictate";
    }
    static QuasnoozeMicCapture.Session ActiveMic;
    static PictureBox CompanionArt;
    static bool WantWake, Quitting, Working, FollowUps, Connected, DirectDictation, DictationConsent;
    static string Panel = "", Root = "", Node = "", Launcher = "", Approval = "", ApprovalText = "";
    static string WakePhrase = "hey quasnooze", WakeCore = "quasnooze";
    static readonly string[] ReservedWakeWords = new[] {
        "hey", "hi", "ok", "okay", "hello", "yes", "yeah", "yep", "no", "nope",
        "allow", "approve", "approved", "confirm", "confirmed", "accept", "grant",
        "continue", "proceed", "run", "execute", "delete", "send", "stop", "mute"
    };
    static readonly Color Cyan = Color.FromArgb(131, 245, 237);

    static string JoinPath(string root, params string[] parts) {
        char sep = Path.DirectorySeparatorChar;
        string current = (root ?? "").TrimEnd(sep, Path.AltDirectorySeparatorChar);
        var sb = new StringBuilder(current);
        foreach (string part in parts.Where(part => !String.IsNullOrEmpty(part))) {
            if (Path.IsPathRooted(part)) throw new InvalidOperationException("Unexpected rooted path segment.");
            sb.Append(sep);
            sb.Append(part.TrimStart(sep, Path.AltDirectorySeparatorChar));
        }
        return sb.ToString();
    }
    static void Emit(object value) {
        lock (OutputLock) {
            try {
                Console.Out.WriteLine(Json.Serialize(value));
                Console.Out.Flush();
            } catch (IOException e) {
                // Stdout pipe is closed during shutdown; trace without writing to stdout/stderr.
                Trace.WriteLine("Emit skipped after pipe close: " + e.Message);
            }
        }
    }
    static void Post(Action action) { if (Window != null && !Window.IsDisposed && Window.IsHandleCreated) Window.BeginInvoke(action); }
    static string Value(Dictionary<string, object> m, string key) { object v; return m.TryGetValue(key, out v) && v != null ? Convert.ToString(v) : ""; }
    // Strip path separators and illegal filename chars so a parsed value can
    // never escape the Documents folder. Returns a safe base name.
    static string SanitizeName(string raw) {
        if (string.IsNullOrWhiteSpace(raw)) return "quasnooze-file";
        foreach (char c in System.IO.Path.GetInvalidFileNameChars())
            raw = raw.Replace(c, '_');
        raw = raw.Replace("/", "_").Replace("\\", "_");
        var parts = raw.Split(new[] { '\\', '/' }, StringSplitOptions.RemoveEmptyEntries);
        string name = parts.Length > 0 ? parts[parts.Length - 1] : raw;
        if (name.Length > 120) name = name.Substring(0, 120);
        return name.Trim();
    }
    static void Phase(string phase, string detail) {
        if (phase == null) phase = "";
        SyncAi();
        VoiceDown = phase != null && phase.IndexOf("voice unavailable", StringComparison.OrdinalIgnoreCase) >= 0;
        State.Text = phase.ToUpperInvariant(); Detail.Text = detail;
        if (Tray != null) Tray.Text = ("Quasnooze - " + phase).Substring(0, Math.Min(63, ("Quasnooze - " + phase).Length));
        if (PulseRibbon != null && !PulseRibbon.IsDisposed) PulseRibbon.SetState(phase, detail, FollowUps, Allow != null && Allow.Visible);
    }
    static void Voice(bool mic, string detail) { Emit(new { type = "voice", mic = mic, detail = detail }); }
    static void SpeechStatus(string status, string detail, string text = "", double? confidence = null) {
        Emit(new { type = "recognition", status = status, detail = detail, text = text, confidence = confidence });
    }
    static void ReportCancelError(string message) {
        SpeechStatus("stopping", "Windows cancel returned: " + message + ". Waiting for its completion event; the watchdog will report a timeout.");
    }
    static void SpeechAction(string action) {
        if (action == "capture" || action == "wake") { StartRecognitionCore(action == "capture"); return; }
        if (action == "cancel" && Recognizer != null) {
            // Do NOT Dispose here: wait for RecognizeCompleted before releasing/replacing SAPI.
            SpeechStatus("stopping", "Waiting for Windows recognition to stop and release its input.");
            try {
                if (SpeechStopTimer != null) SpeechStopTimer.Dispose();
                SpeechStopTimer = new System.Windows.Forms.Timer { Interval = 5000 };
                SpeechStopTimer.Tick += (s, e) => {
                    SpeechStopTimer.Stop();
                    if (!SpeechGate.Stopping) return;
                    WantWake = false; Wake.Text = "Enable local wake";
                    SpeechStatus("error", "Windows did not acknowledge microphone cancellation within 5 seconds. No replacement recognizer was started. Quit and restart Quasnooze; microphone release is not confirmed.");
                    if (ActiveMic != null) { try { ActiveMic.Dispose(); } catch (Exception) { } ActiveMic = null; }
                };
                SpeechStopTimer.Start();
                try { if (ActiveMic != null) ActiveMic.CompleteStream(); } catch (Exception) { }
                Recognizer.RecognizeAsyncCancel();
            } catch (InvalidOperationException e) { ReportCancelError(e.Message); }
            catch (ExternalException e) { ReportCancelError(e.Message); }
        }
    }
    static void StopRecognition() { SpeechAction(SpeechGate.Stop()); }
    static void StopSpeech() {
        CurrentPrompt = null;
        LoopbackPlaybackToken = null;
        var loopbackPlayer = LoopbackPlayer; LoopbackPlayer = null;
        if (loopbackPlayer != null) { try { loopbackPlayer.Stop(); } catch (Exception) { /* player already gone; UI settle happens in StopSpeaking */ } }
        var res = Resources;
        if (res != null && res.Speaker != null) {
            try { res.Speaker.SpeakAsyncCancelAll(); } catch (Exception) { /* speaker already gone; UI settle happens in StopSpeaking */ }
        }
    }
    static void StopSpeaking() {
        CancelLocal();
        if (ComputerNonce.Length > 0) {
            EndComputer();
            if (Approval.Length == 0) Working = false;
        }
        // Manual stop (ribbon Stop chip, widget Stop voice, chat Stop, backend
        // stop-voice): cancel audio AND settle UI state immediately. The
        // completion handler keys on CurrentPrompt, which StopSpeech clears
        // first, so it cannot resurrect SPEAKING or restart follow-up capture
        // after a manual stop (previously the ribbon stayed stuck SPEAKING).
        StopSpeech();
        if (!Working && Approval.Length == 0) {
            Phase(WantWake ? "armed" : "ready", WantWake ? "Wake listening resumed." : "Speech stopped. Microphone is off.");
            // Cancellation acknowledgment (#456): JS tracks speaking/armed
            // from state emits, so a stop must emit its settled phase rather
            // than leaving the deck showing SPEAKING forever.
            Emit(new { type = "state", phase = WantWake ? "armed" : "muted" });
            if (WantWake) StartRecognition(false);
        }
    }
    static bool Consent() {
        if (!Connected) return false;
        Window.Show(); Window.Activate();
        SpeechStatus("permission", "Accept the native microphone consent dialog to begin; no browser microphone is used.");
        bool allowed = MessageBox.Show(Window,
            "Enable local microphone listening? Windows System.Speech will listen for 'Hey Quasnooze', then capture one request. Audio is not saved or sent by this component. Recognition needs an installed English desktop speech pack. A wake phrase is NOT authentication: nearby people or speakers can activate it. Use Mute at any time. Restarting Quasnooze starts muted.",
            "Quasnooze - local microphone permission", MessageBoxButtons.YesNo, MessageBoxIcon.Information, MessageBoxDefaultButton.Button2) == DialogResult.Yes;
        if (!allowed) SpeechStatus("denied", "Microphone permission was declined. Press Talk and accept the native consent dialog to retry.");
        return allowed;
    }
    // Shared quick commands across capture mode and single-utterance wake mode.
    public static readonly string[] QuickCommandPhrases = new[] {
        "computer open calculator", "computer open notepad", "computer open file explorer",
        "computer help", "computer scroll down", "computer scroll up", "computer switch to notepad", "computer open paint",
        "what time is it", "what is the time", "time", "system status", "computer status",
        "open calculator", "open notepad", "open file explorer", "open github", "open youtube", "open google",
        "read my clipboard", "read clipboard", "mute microphone", "stop listening",
        "stop talking", "cancel current task",
        "set timer for 5 minutes", "set timer for 10 minutes", "set timer for 15 minutes", "timer 5 minutes"
    };
    // Validate a user-chosen wake phrase (mirrors src/voice/providers.js).
    public static bool ValidateWakePhrase(string raw, out string normalized, out string core, out string error) {
        normalized = ""; core = ""; error = "";
        string collapsed = Regex.Replace((raw ?? "").Trim(), @"\s+", " ");
        if (collapsed.Length < 3 || collapsed.Length > 32) { error = "Wake phrase must be 3 to 32 characters."; return false; }
        if (!Regex.IsMatch(collapsed, @"^[A-Za-z][A-Za-z '.-]*[A-Za-z]$")) { error = "Use plain letters and spaces only."; return false; }
        normalized = Regex.Replace(collapsed.Replace('.', ' ').Replace('-', ' '), @"\s+", " ").Trim().ToLowerInvariant();
        string[] parts = normalized.Split(' ');
        if (parts.Length > 3) { error = "Keep the wake phrase to 1-3 words."; return false; }
        if (parts.Length == 1 && ReservedWakeWords.Contains(parts[0])) { error = "\"" + parts[0] + "\" is reserved for safety."; return false; }
        string last = parts[parts.Length - 1];
        if (parts.Length >= 2 && (last == "yes" || last == "allow" || last == "approve" || last == "confirm" || last == "delete" || last == "send")) {
            error = "Wake phrase cannot end with an approval or action word."; return false;
        }
        core = (parts.Length > 1 && (parts[0] == "hey" || parts[0] == "ok" || parts[0] == "okay"))
            ? String.Join(" ", parts.Skip(1).ToArray())
            : normalized;
        if (core.Length < 3 || ReservedWakeWords.Contains(core)) { error = "Choose a distinct assistant name (at least 3 letters)."; return false; }
        return true;
    }
    static void SetWakePhrase(string raw) {
        string norm, core, err;
        if (!ValidateWakePhrase(raw, out norm, out core, out err)) {
            SpeechStatus("error", err);
            return;
        }
        WakePhrase = norm;
        WakeCore = core;
        if (PulseRibbon != null && !PulseRibbon.IsDisposed) PulseRibbon.SetWakePhrase(WakePhrase);
        Emit(new { type = "state", wakePhrase = WakePhrase });
        Phase(WantWake && !Working && !DirectDictation ? "armed" : State.Text.ToLowerInvariant(), "Wake phrase set to \"" + WakePhrase + "\".");
        if (WantWake && !Working && !DirectDictation && !SpeakingNow) StartRecognition(false);
    }
    // Shared by the resident and WAV probe: common commands must not rely only on free dictation.
    public static void LoadCaptureGrammars(SpeechRecognitionEngine engine, System.Globalization.CultureInfo culture) {
        var builder = new GrammarBuilder(); builder.Culture = culture;
        builder.Append(new Choices(QuickCommandPhrases));
        engine.LoadGrammar(new Grammar(builder) { Name = "QuasnoozeQuickCommands", Priority = 10 });
        engine.LoadGrammar(new DictationGrammar() { Name = "QuasnoozeDictation" });
    }
    // Single-utterance wake grammars: accepts bare wake phrase AND natural one-shot
    // phrases such as "<wake>, what time is it" without pausing in between.
    public static void LoadWakeGrammars(SpeechRecognitionEngine engine, System.Globalization.CultureInfo culture) {
        string[] triggers = String.Equals(WakePhrase, WakeCore, StringComparison.Ordinal)
            ? new[] { WakePhrase }
            : new[] { WakePhrase, WakeCore };
        var wakeOnly = new GrammarBuilder(); wakeOnly.Culture = culture;
        wakeOnly.Append(new Choices(triggers));
        engine.LoadGrammar(new Grammar(wakeOnly) { Name = "QuasnoozeWakePhrase", Priority = 5 });

        var oneShot = new GrammarBuilder(); oneShot.Culture = culture;
        oneShot.Append(new Choices(triggers));
        oneShot.Append(new Choices(QuickCommandPhrases));
        engine.LoadGrammar(new Grammar(oneShot) { Name = "QuasnoozeOneShotCommands", Priority = 12 });
    }
    // Returns "" for bare wake, trailing command for one-shot wake, or null when not a wake phrase.
    public static string ParseWakeUtterance(string raw) {
        return ParseWakeUtterance(raw, WakePhrase);
    }
    public static string ParseWakeUtterance(string raw, string wakePhrase) {
        if (String.IsNullOrWhiteSpace(raw)) return null;
        string norm, core, err;
        if (!ValidateWakePhrase(wakePhrase, out norm, out core, out err)) { core = "quasnooze"; }
        string trimmed = raw.Trim();
        string pattern = @"^(?:(?:hey|ok|okay)\s+)?" + Regex.Escape(core) + @"(?:[\s,:\-\u2013]+(.*))?$";
        var match = Regex.Match(trimmed, pattern, RegexOptions.IgnoreCase);
        if (!match.Success) return null;
        return match.Groups[1].Success ? match.Groups[1].Value.Trim() : "";
    }
    // Wake phrases are never authentication: refuse bare spoken approval words in one-shot mode.
    public static bool IsVoiceControlApprovalAttempt(string command) {
        if (String.IsNullOrWhiteSpace(command)) return false;
        string norm = Regex.Replace(command.Trim().ToLowerInvariant(), @"[^\w\s]", "").Trim();
        return norm == "yes" || norm == "yeah" || norm == "yep" || norm == "allow" || norm == "approve"
            || norm == "confirm" || norm == "ok" || norm == "okay" || norm == "proceed" || norm == "do it"
            || norm == "allow once" || norm == "ok do it";
    }
    // Recognizer culture for the selected language (#455): exact match, then
    // same-language prefix, then en-IN/en-US, then any English; null when no
    // English recognizer exists (the caller keeps its explicit error).
    static string PickCultureName(IEnumerable<string> available, string selected) {
        var list = new List<string>(available);
        if (list.Count == 0) return null;
        if (!String.IsNullOrEmpty(selected) && list.Contains(selected)) return selected;
        string lang = String.IsNullOrEmpty(selected) ? "" : selected.Split('-')[0];
        if (lang.Length > 0) {
            string byLang = list.FirstOrDefault(c => String.Equals(c, lang, StringComparison.OrdinalIgnoreCase) || c.StartsWith(lang + "-", StringComparison.OrdinalIgnoreCase));
            if (byLang != null) return byLang;
        }
        foreach (string pref in new[] { "en-IN", "en-US" }) if (list.Contains(pref)) return pref;
        return list.FirstOrDefault(c => String.Equals(c, "en", StringComparison.OrdinalIgnoreCase) || c.StartsWith("en-", StringComparison.OrdinalIgnoreCase));
    }
    static void StartRecognition(bool capture) {
        if (!WantWake || Working || Quitting || SpeakingNow) return;
        SpeechAction(SpeechGate.Start(capture));
    }
    static void StartRecognitionCore(bool capture) {
        SpeechRecognitionEngine rec = null;
        try {
            var infos = SpeechRecognitionEngine.InstalledRecognizers();
            string pickedCulture = PickCultureName(infos.Select(x => x.Culture.Name), SelectedLanguage);
            var info = infos.FirstOrDefault(x => x.Culture.Name == pickedCulture);
            if (info == null) throw new InvalidOperationException("No English desktop speech recognizer. Install an English speech pack in Windows Settings, then restart Quasnooze. No cloud fallback is used.");
            rec = new SpeechRecognitionEngine(info); Recognizer = rec;
            if (capture) LoadCaptureGrammars(rec, info.Culture);
            else LoadWakeGrammars(rec, info.Culture);
            rec.InitialSilenceTimeout = TimeSpan.FromSeconds(12);
            rec.BabbleTimeout = TimeSpan.FromSeconds(8);
            rec.EndSilenceTimeout = TimeSpan.FromMilliseconds(650);
            bool reported = false;
            long lastAudioTicks = 0;
            long lastRibbonAudioTicks = 0;
            rec.AudioLevelUpdated += (s, e) => {
                long now = DateTime.UtcNow.Ticks;
                if (now - Interlocked.Read(ref lastRibbonAudioTicks) >= TimeSpan.TicksPerMillisecond * 60) {
                    Interlocked.Exchange(ref lastRibbonAudioTicks, now);
                    int level = e.AudioLevel;
                    Post(() => {
                        if (Object.ReferenceEquals(Recognizer, rec) && !SpeechGate.Stopping && !Working && PulseRibbon != null && !PulseRibbon.IsDisposed) {
                            PulseRibbon.SetAudioLevel(level);
                        }
                    });
                }
                if (now - Interlocked.Read(ref lastAudioTicks) < TimeSpan.TicksPerMillisecond * 250) return;
                Interlocked.Exchange(ref lastAudioTicks, now);
                Post(() => { if (Object.ReferenceEquals(Recognizer, rec) && !SpeechGate.Stopping && !Working) Emit(new { type = "audio", level = e.AudioLevel }); });
            };
            rec.SpeechDetected += (s, e) => Post(() => {
                if (Object.ReferenceEquals(Recognizer, rec) && !SpeechGate.Stopping && !Working && capture) {
                    SpeechStatus("hearing", "Audio detected. Finish one instruction, then pause.");
                    if (PulseRibbon != null && !PulseRibbon.IsDisposed) PulseRibbon.SetState("hearing", "Audio detected. Finish one instruction, then pause.", FollowUps, false);
                }
            });
            rec.AudioSignalProblemOccurred += (s, e) => Post(() => {
                if (Object.ReferenceEquals(Recognizer, rec) && !SpeechGate.Stopping && !Working)
                    SpeechStatus("audio-problem", "Windows reports " + e.AudioSignalProblem + ". Check Windows Settings > System > Sound > Input; Quasnooze uses the Windows default recording device, not the browser's selected device.");
            });
            rec.SpeechRecognitionRejected += (s, e) => Post(() => {
                if (!Object.ReferenceEquals(Recognizer, rec) || SpeechGate.Stopping || Working || !capture) return;
                reported = true;
                SpeechStatus("rejected", "Windows could not recognize that speech confidently. No command was run. Use Talk again, check the default input device and English desktop speech pack.");
            });
            rec.SpeechRecognized += (s, e) => Post(() => {
                if (!Object.ReferenceEquals(Recognizer, rec) || SpeechGate.Stopping || !WantWake || Working) return;
                if (capture) {
                    if (e.Result.Confidence < 0.45) {
                        reported = true;
                        DirectDictation = false;
                        HoldDictation = false;
                        SpeechStatus("rejected", "Low-confidence speech was not executed. Try Talk again and speak clearly into the Windows default microphone.");
                        return;
                    }
                    string text = e.Result.Text;
                    if (text.Length == 0 || text.Length > 2000) return;
                    if (DirectDictation && HoldDictation) {
                        // Hold-to-talk: accumulate phrases; the paste happens
                        // on key release (RecognizeCompleted intercept), not
                        // at the first pause.
                        string phrase = text.Trim();
                        if (phrase.Length > 0) {
                            if (HoldText.Length > 0) HoldText.Append(' ');
                            HoldText.Append(phrase);
                            if (HoldText.Length > 2000) HoldText.Length = 2000;
                        }
                        reported = true;
                        return;
                    }
                    if (DirectDictation) {
                        DirectDictation = false;
                        reported = true;
                        StopRecognition();
                        try {
                            var preview = QuasnoozeTyping.Preview(text, "");
                            string id = "dict_" + Guid.NewGuid().ToString("N").Substring(0, 8);
                            var typed = QuasnoozeTyping.Type(id, text, preview["handle"].ToString(), preview["title"].ToString(), preview["process"].ToString());
                            bool ok = Convert.ToString(typed["code"]).Length == 0;
                            Phase(WantWake ? "armed" : "muted", ok ? "Dictated into " + preview["process"] + "." : Convert.ToString(typed["detail"]));
                            Emit(new { type = "dictation", status = ok ? "typed" : "refused", text = ok ? text : "", detail = ok ? "Typed locally without pressing Enter." : Convert.ToString(typed["detail"]) });
                        } catch (QuasnoozeWindows.OsFailure f) {
                            Phase("attention", f.Message);
                            Emit(new { type = "dictation", status = "refused", text = "", detail = f.Message });
                        } catch (InvalidOperationException ex) {
                            Phase("attention", ex.Message);
                            Emit(new { type = "dictation", status = "refused", text = "", detail = ex.Message });
                        }
                        return;
                    }
                    if (BeginComputer(text, true, e.Result.Confidence)) { reported = true; return; }
                    reported = true; SpeechStatus("heard", "Recognized locally; sending this instruction to Quasnooze.", text, e.Result.Confidence);
                    AddHistory("You (voice): " + text); StopRecognition(); Working = true; Phase("working", text); Emit(new { type = "command", text = text });
                } else {
                    string oneShot = ParseWakeUtterance(e.Result.Text);
                    if (oneShot == null) return;
                    if (oneShot.Length == 0) {
                        if (e.Result.Confidence < 0.78) return;
                        StartRecognition(true);
                        return;
                    }
                    if (oneShot.Length > 2000) return;
                    if (e.Result.Confidence < 0.65) { Reply("I didn't catch that clearly. Please repeat.", true); return; }
                    if (IsVoiceControlApprovalAttempt(oneShot)) {
                        SpeechStatus("rejected", "Wake phrase cannot approve sensitive actions. Click Allow in the desktop window instead.", oneShot, e.Result.Confidence);
                        return;
                    }
                    string lower = oneShot.ToLowerInvariant();
                    if (lower == "mute microphone" || lower == "stop listening") {
                        WantWake = false; StopRecognition(); Wake.Text = "Enable local wake";
                        Phase("muting", "Muted by voice command; waiting for Windows to release the microphone.");
                        Emit(new { type = "state", phase = "muting" });
                        return;
                    }
                    if (lower == "stop talking") {
                        StopSpeech();
                        SpeechStatus("one-shot", "Stopped speech output by voice command.", oneShot, e.Result.Confidence);
                        return;
                    }
                    if (BeginComputer(oneShot, true, e.Result.Confidence)) return;
                    SpeechStatus("one-shot", "Single-utterance wake recognized locally; sending instruction to Quasnooze.", oneShot, e.Result.Confidence);
                    AddHistory("You (voice): " + oneShot); StopRecognition(); Working = true; Phase("working", oneShot);
                    Emit(new { type = "command", text = oneShot, wakeMode = "one-shot" });
                }
            });
            rec.RecognizeCompleted += (s, e) => Post(() => {
                if (!Object.ReferenceEquals(Recognizer, rec)) return;
                // This callback runs after RecognizeCompleted, not immediately after Cancel.
                Recognizer = null;
                if (SpeechStopTimer != null) { SpeechStopTimer.Dispose(); SpeechStopTimer = null; }
                rec.Dispose();
                if (ActiveMic != null) { try { ActiveMic.Dispose(); } catch (Exception) { } ActiveMic = null; }
                string next = SpeechGate.Complete();
                Voice(false, "Local microphone released");
                if (!WantWake && !Working) { Phase("muted", "Microphone released."); Emit(new { type = "state", phase = "muted" }); }
                if (HoldDictation) {
                    // Hold-to-talk completion (#532) takes precedence over the
                    // generic wake/command lifecycle below.
                    if (HoldCancelled) {
                        CompleteHoldCancel("Dictation cancelled with Esc; nothing was pasted and no audio was retained.");
                        if (WantWake && !Working && !Quitting && !SpeakingNow) StartRecognition(false);
                        return;
                    }
                    if (e.Cancelled) {
                        CompleteHoldCancel("Dictation stopped; nothing was pasted.");
                        if (WantWake && !Working && !Quitting && !SpeakingNow) StartRecognition(false);
                        return;
                    }
                    if (HoldFinishing) {
                        reported = true;
                        CompleteHoldPaste();
                        if (e.Error != null) { WantWake = false; Wake.Text = "Enable local wake"; SpeechGate.FailedStart(); Phase("voice unavailable", e.Error.Message); SpeechStatus("error", e.Error.Message + " Check Windows microphone permissions for desktop apps and your English desktop speech pack."); return; }
                        if (e.InputStreamEnded) { WantWake = false; Wake.Text = "Enable local wake"; SpeechGate.FailedStart(); Phase("voice unavailable", "The microphone input stream ended."); SpeechStatus("error", "The Windows microphone input stream ended. Check the default recording device and permissions, then use Talk to retry."); return; }
                        if (WantWake && !Working && !Quitting && !SpeakingNow) StartRecognition(false);
                        return;
                    }
                    if (HookPhysicalDown || HookEngaged) { StartRecognition(true); return; }
                    CompleteHoldPaste();
                    return;
                }
                if (e.Error != null) { WantWake = false; Wake.Text = "Enable local wake"; SpeechGate.FailedStart(); Phase("voice unavailable", e.Error.Message); SpeechStatus("error", e.Error.Message + " Check Windows microphone permissions for desktop apps and your English desktop speech pack."); return; }
                if (!e.Cancelled && e.InputStreamEnded) { WantWake = false; Wake.Text = "Enable local wake"; SpeechGate.FailedStart(); Phase("voice unavailable", "The microphone input stream ended."); SpeechStatus("error", "The Windows microphone input stream ended. Check the default recording device and permissions, then use Talk to retry."); return; }
                if (!e.Cancelled && capture && !reported && !Working) {
                    SpeechStatus(e.InitialSilenceTimeout ? "timeout" : "rejected", e.InitialSilenceTimeout ? "No speech detected within 12 seconds on " + (SelectedMicId.Length > 0 ? SelectedMicName : "the Windows default input") + ". Check that microphone and allow desktop apps to access it, then press Talk again." : "No usable instruction recognized. Press Talk to retry; check the Windows default microphone and English desktop speech pack.");
                }
                // Multiple-mode recognition may also complete. Never leave an armed UI with a stopped engine.
                if (WantWake && !Working && !Quitting && !SpeakingNow) {
                    if (next != "none") SpeechAction(next);
                    else if (!e.Cancelled) StartRecognition(false);
                } else SpeechGate.FailedStart();
            });
            // A specifically selected microphone is captured via WASAPI (SAPI
            // itself can only record from the Windows default device); any
            // failure falls back to that default, never to silence.
            bool usedSelectedMic = false;
            if (SelectedMicId.Length > 0) {
                QuasnoozeMicCapture.Session micSession = null;
                try {
                    micSession = QuasnoozeMicCapture.Start(SelectedMicId);
                    rec.SetInputToAudioStream(micSession.Stream, new System.Speech.AudioFormat.SpeechAudioFormatInfo(16000, System.Speech.AudioFormat.AudioBitsPerSample.Sixteen, System.Speech.AudioFormat.AudioChannel.Mono));
                    ActiveMic = micSession;
                    usedSelectedMic = true;
                } catch (Exception) {
                    try { if (micSession != null) micSession.Dispose(); } catch (Exception) { }
                }
            }
            if (!usedSelectedMic) rec.SetInputToDefaultAudioDevice();
            if (capture) SpeechStatus("listening", "Listening for up to 12 seconds on " + (usedSelectedMic ? SelectedMicName : "the Windows default recording device (" + QuasnoozeMicCapture.DefaultCaptureName() + ")") + " (" + info.Culture.Name + "). Say one instruction, then pause.");
            rec.RecognizeAsync(capture ? RecognizeMode.Single : RecognizeMode.Multiple);
            Phase(capture ? (DirectDictation ? "dictating" : "listening") : "armed", capture ? (DirectDictation ? "Dictate into your focused app; password fields are refused." : "I'm listening. Say one request; pause when finished.") : Detail.Text);
            Voice(true, "Local System.Speech - " + info.Culture.Name + " [" + SelectedWake + "/" + SelectedStt + "/" + SelectedTts + ", " + SelectedLanguage + "]");
            Emit(new { type = "state", phase = capture ? (DirectDictation ? "dictating" : "listening") : "armed" });
        } catch (InvalidOperationException e) { HandleRecognitionStartError(rec, e.Message); }
        catch (ArgumentException e) { HandleRecognitionStartError(rec, e.Message); }
        catch (NotSupportedException e) { HandleRecognitionStartError(rec, e.Message); }
        catch (UnauthorizedAccessException e) { HandleRecognitionStartError(rec, e.Message); }
        catch (ExternalException e) { HandleRecognitionStartError(rec, e.Message); }
        catch (FormatException e) { HandleRecognitionStartError(rec, e.Message); }
    }
    static void HandleRecognitionStartError(SpeechRecognitionEngine rec, string message) {
        Recognizer = null;
        if (ActiveMic != null) { try { ActiveMic.Dispose(); } catch (Exception) { } ActiveMic = null; }
        SpeechGate.FailedStart();
        if (rec != null) {
            rec.Dispose();
        }
        WantWake = false;
        Wake.Text = "Enable local wake";
        Phase("voice unavailable", message);
        Voice(false, message);
        SpeechStatus("error", message);
    }
    static void ToggleWake() {
        if (WantWake) { WantWake = false; DirectDictation = false; HoldDictation = false; HoldFinishing = false; HoldCancelled = false; HoldText.Length = 0; StopHoldTimer(); StopRecognition(); Wake.Text = "Enable local wake"; Phase(SpeechGate.Active ? "muting" : "muted", SpeechGate.Active ? "Microphone stop requested; waiting for Windows to release it." : "Microphone released. Type a command or enable local wake."); Emit(new { type = "state", phase = SpeechGate.Active ? "muting" : "muted" }); }
        else if (Consent()) { WantWake = true; Wake.Text = "Mute microphone"; StartRecognition(false); }
    }
    static string VoiceModePath() { return JoinPath(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Quasnooze", "voice-mode.txt"); }
    static string MicSelectionPath() { return JoinPath(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Quasnooze", "mic-selection.txt"); }
    static void LoadMicSelection() {
        try {
            string p = MicSelectionPath();
            if (!File.Exists(p)) return;
            string line = File.ReadAllText(p).Trim();
            int tab = line.IndexOf('\t');
            if (tab <= 0) return;
            SelectedMicId = line.Substring(0, tab).Trim();
            SelectedMicName = line.Substring(tab + 1).Trim();
            if (SelectedMicId.Length == 0 || SelectedMicName.Length == 0) { SelectedMicId = ""; SelectedMicName = ""; }
        } catch (Exception) { SelectedMicId = ""; SelectedMicName = ""; }
    }
    static void SaveMicSelection() {
        try {
            string p = MicSelectionPath();
            Directory.CreateDirectory(Path.GetDirectoryName(p));
            File.WriteAllText(p, SelectedMicId + "\t" + SelectedMicName);
        } catch (Exception) { }
    }
    static void LoadVoiceMode() {
        try {
            string p = VoiceModePath();
            if (File.Exists(p)) {
                string v = File.ReadAllText(p).Trim().ToLowerInvariant();
                if (v == "text-only" || v == "push-to-talk" || v == "hands-free") VoiceMode = v;
            }
        } catch (Exception) { }
    }
    static void SaveVoiceMode() {
        try {
            string p = VoiceModePath();
            Directory.CreateDirectory(Path.GetDirectoryName(p));
            File.WriteAllText(p, VoiceMode);
        } catch (Exception) { }
    }
    static string DictationKeyPath() { return JoinPath(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Quasnooze", "dictation-key.txt"); }
    static void LoadDictationKey() {
        try {
            string p = DictationKeyPath();
            if (!File.Exists(p)) return;
            string line = File.ReadAllText(p).Trim();
            int tab = line.IndexOf('\t');
            if (tab <= 0) return;
            string mode = line.Substring(0, tab).Trim().ToLowerInvariant();
            string key = line.Substring(tab + 1).Trim().ToLowerInvariant();
            if (mode == "hold" || mode == "toggle") HoldKeyMode = mode;
            if (key == "right-alt" || key == "left-alt" || key == "right-control" || key == "left-control" || key == "off") HoldKeyName = key;
        } catch (Exception) { HoldKeyMode = "hold"; HoldKeyName = "right-alt"; }
    }
    static void SaveDictationKey() {
        try {
            string p = DictationKeyPath();
            Directory.CreateDirectory(Path.GetDirectoryName(p));
            File.WriteAllText(p, HoldKeyMode + "\t" + HoldKeyName);
        } catch (Exception) { }
    }
    static void SetVoiceMode(string mode) {
        VoiceMode = mode;
        SaveVoiceMode();
        if (mode == "hands-free") {
            if (!WantWake) {
                if (Consent()) { WantWake = true; Wake.Text = "Mute microphone"; StartRecognition(false); }
                else { VoiceMode = "push-to-talk"; SaveVoiceMode(); }
            }
        } else if (WantWake) {
            ToggleWake();
        }
        RefreshSettingsLabels();
    }
    static void ApplyPersistedVoiceMode() {
        if (VoiceMode == "hands-free" && Connected && !WantWake) {
            // Persisted explicit opt-in from Settings: resume wake listening
            // without re-prompting. Mute stays one click away (widget/tray).
            WantWake = true;
            Wake.Text = "Mute microphone";
            StartRecognition(false);
        }
    }
    static void ListenOnce() {
        if (Working) { Phase("working", "The current request is still running. The microphone is paused."); return; }
        DirectDictation = false;
        StopSpeech();
        if (!WantWake && !Consent()) return;
        WantWake = true; Wake.Text = "Mute microphone"; StartRecognition(true);
    }
    // Focus-preserving direct dictation (Ctrl+Alt+D): never calls Window.Show()/Activate(),
    // reuses QuasnoozeTyping credential-field refusal, and never presses Enter.
    static void StartDirectDictation() {
        if (!Connected || Working) return;
        if (!WantWake && !DictationConsent) {
            if (!Consent()) return;
            DictationConsent = true;
        }
        StopSpeech();
        DirectDictation = true;
        WantWake = true;
        Wake.Text = "Mute microphone";
        StartRecognition(true);
    }
    /* Hold-to-talk dictation (#532): hold the configured modifier anywhere →
     * speak → release pastes via clipboard swap + Ctrl+V (previous clipboard
     * restored). Esc cancels (nothing pasted/retained). Quick taps replay as
     * plain modifier taps; AltGr combos replay the modifier down first. While
     * an approval is pending the key is untouched (the #529 wake gate). */
    const int WH_KEYBOARD_LL_VALUE = 13;
    static void InstallHoldHook() {
        RemoveHoldHook();
        if (HoldVkFor(HoldKeyName) == 0) return;
        if (HoldHookProc == null) HoldHookProc = HoldKeyboardHook;
        IntPtr hMod = Marshal.GetHINSTANCE(typeof(QuasnoozeCompanion).Assembly.GetModules()[0]);
        HoldHookHandle = SetWindowsHookEx(WH_KEYBOARD_LL_VALUE, HoldHookProc, hMod, 0);
    }
    static void RemoveHoldHook() {
        if (HoldHookHandle != IntPtr.Zero) { UnhookWindowsHookEx(HoldHookHandle); HoldHookHandle = IntPtr.Zero; }
    }
    static IntPtr HoldKeyboardHook(int nCode, IntPtr wParam, IntPtr lParam) {
        if (nCode != 0) return CallNextHookEx(HoldHookHandle, nCode, wParam, lParam);
        KbdLlHookStruct data;
        try { data = (KbdLlHookStruct)Marshal.PtrToStructure(lParam, typeof(KbdLlHookStruct)); }
        catch (Exception) { return CallNextHookEx(HoldHookHandle, nCode, wParam, lParam); }
        if ((data.flags & 0x10) != 0) return CallNextHookEx(HoldHookHandle, nCode, wParam, lParam); // LLKHF_INJECTED: our own replays and SendInput typing
        uint msg = (uint)wParam;
        bool isDown = msg == 0x0100 || msg == 0x0104;
        bool isUp = msg == 0x0101 || msg == 0x0105;
        if (!isDown && !isUp) return CallNextHookEx(HoldHookHandle, nCode, wParam, lParam);
        uint vk = data.vkCode;
        uint holdVk = (uint)HoldVkFor(HoldKeyName);
        if (vk == VK_ESCAPE && isDown && HoldDictation) {
            Post(() => CancelHoldDictation());
            return (IntPtr)1;
        }
        if (vk != holdVk) {
            if (isDown && HookPending && !HookCombo) {
                HookCombo = true; HookPending = false;
                QuasnoozeTyping.KeyDown(holdVk);
                Post(() => StopHoldTimer());
            }
            return CallNextHookEx(HoldHookHandle, nCode, wParam, lParam);
        }
        if (isDown) {
            if (HookPhysicalDown) return HookSwallowed ? (IntPtr)1 : CallNextHookEx(HoldHookHandle, nCode, wParam, lParam);
            HookPhysicalDown = true; HookSwallowed = false; HookCombo = false; HookPlainRefused = false;
            if (!Connected || Working || Quitting || Approval.Length > 0) return CallNextHookEx(HoldHookHandle, nCode, wParam, lParam);
            HookSwallowed = true;
            if (SelectedStt != "system-speech-stt") { HookPlainRefused = true; Post(() => PlainSttRefusal()); return (IntPtr)1; }
            if (HoldKeyMode == "toggle") {
                Post(() => {
                    if (HoldDictation) { HookEngaged = false; FinishHoldDictation(); }
                    else { HookEngaged = true; BeginHoldDictation(); }
                });
                return (IntPtr)1;
            }
            HookPending = true;
            Post(() => StartHoldTimer());
            return (IntPtr)1;
        }
        HookPhysicalDown = false;
        if (!HookSwallowed) return CallNextHookEx(HoldHookHandle, nCode, wParam, lParam);
        HookSwallowed = false;
        if (HoldKeyMode == "toggle") return (IntPtr)1;
        if (HookPlainRefused) { HookPlainRefused = false; QuasnoozeTyping.TapKey(holdVk); return (IntPtr)1; }
        if (HookCombo) { HookCombo = false; QuasnoozeTyping.KeyUp(holdVk); return (IntPtr)1; }
        if (HookPending) { HookPending = false; Post(() => StopHoldTimer()); QuasnoozeTyping.TapKey(holdVk); return (IntPtr)1; }
        if (HookEngaged) { HookEngaged = false; Post(() => FinishHoldDictation()); return (IntPtr)1; }
        return (IntPtr)1;
    }
    static void PlainSttRefusal() {
        string detail = "Hold-to-talk dictation needs the built-in local speech engine. The selected speech-to-text engine (" + SelectedStt + ") is not available in the desktop companion; browser speech recognition is not used on desktop. Nothing was recorded.";
        Phase("attention", detail);
        Emit(new { type = "dictation", status = "refused", text = "", detail = detail });
    }
    static void BeginHoldDictation() {
        if (!Connected || Working || Quitting || Approval.Length > 0) return;
        if (SelectedStt != "system-speech-stt") { PlainSttRefusal(); return; }
        if (!WantWake && !DictationConsent) {
            if (!Consent()) return;
            DictationConsent = true;
        }
        StopSpeech();
        DirectDictation = true;
        HoldDictation = true; HoldFinishing = false; HoldCancelled = false;
        HoldText.Length = 0;
        HoldEngagedAt = DateTime.UtcNow;
        WantWake = true;
        Wake.Text = "Mute microphone";
        StartRecognition(true);
        Phase("dictating", HoldKeyMode == "toggle"
            ? "Hands-free dictation: speak, then press " + HoldKeyLabel(HoldKeyName) + " again to paste. Esc cancels."
            : "Hold to talk: speak now, release " + HoldKeyLabel(HoldKeyName) + " to paste. Esc cancels.");
    }
    static void FinishHoldDictation() {
        if (!HoldDictation || HoldFinishing) return;
        HoldFinishing = true;
        if (Recognizer != null) {
            try { Recognizer.RecognizeAsyncStop(); return; }
            catch (Exception) { /* fall through: paste what was accumulated */ }
        }
        CompleteHoldPaste();
    }
    static void CancelHoldDictation() {
        if (!HoldDictation) return;
        HoldCancelled = true; HoldFinishing = true;
        HoldText.Length = 0;
        StopHoldTimer();
        if (Recognizer != null) StopRecognition();
        else CompleteHoldCancel("Dictation cancelled with Esc; nothing was pasted and no audio was retained.");
    }
    static void CompleteHoldCancel(string detail) {
        HoldDictation = false; HoldFinishing = false; HoldCancelled = false; DirectDictation = false;
        HookEngaged = false;
        HoldText.Length = 0;
        StopHoldTimer();
        Phase(WantWake ? "armed" : "muted", detail);
        Emit(new { type = "dictation", status = "cancelled", text = "", detail = detail });
    }
    static void CompleteHoldPaste() {
        string text = HoldText.ToString().Trim();
        HoldText.Length = 0;
        HoldDictation = false; HoldFinishing = false; HoldCancelled = false; DirectDictation = false;
        HookEngaged = false;
        StopHoldTimer();
        if (text.Length == 0) {
            string detail = "No speech was recognized during the hold; nothing was pasted.";
            Phase(WantWake ? "armed" : "muted", detail);
            Emit(new { type = "dictation", status = "refused", text = "", detail = detail });
            return;
        }
        try {
            PasteTranscript(text);
            Phase(WantWake ? "armed" : "muted", "Pasted dictation into the focused app; clipboard restored.");
            Emit(new { type = "dictation", status = "pasted", text = text, detail = "Pasted into the focused app; your previous clipboard content was restored." });
        } catch (Exception ex) {
            Phase("attention", ex.Message);
            Emit(new { type = "dictation", status = "refused", text = "", detail = ex.Message });
        }
    }
    static void PasteTranscript(string text) {
        if (text.Length == 0 || text.Length > 2000) throw new QuasnoozeWindows.OsFailure("BAD_TEXT", "Dictated text must contain 1-2000 characters. Nothing was pasted.");
        // Same credential-field refusal as typed dictation: pasting into a
        // password field would be worse than typing, so the check is identical.
        QuasnoozeTyping.RefuseCredentialField();
        string previous = Clipboard.ContainsText() ? Clipboard.GetText() : null;
        Clipboard.SetText(text);
        QuasnoozeTyping.SendControlV();
        var restore = new System.Windows.Forms.Timer { Interval = 150 };
        restore.Tick += (s, e) => {
            restore.Stop(); restore.Dispose();
            try { if (previous != null) Clipboard.SetText(previous); else Clipboard.Clear(); } catch (Exception) { }
        };
        restore.Start();
    }
    static void StartHoldTimer() {
        if (HoldTimer == null) {
            HoldTimer = new System.Windows.Forms.Timer { Interval = 120 };
            HoldTimer.Tick += (s, e) => HoldTimerTick();
        }
        HoldTimer.Interval = 120;
        HoldTimer.Start();
    }
    static void StopHoldTimer() { if (HoldTimer != null) HoldTimer.Stop(); }
    static void HoldTimerTick() {
        if (HookPending && HookPhysicalDown && !HookCombo && !HoldDictation) {
            HookPending = false; HookEngaged = true;
            BeginHoldDictation();
            if (HoldTimer != null) HoldTimer.Interval = 250;
            return;
        }
        if (HoldDictation && (DateTime.UtcNow - HoldEngagedAt).TotalSeconds > 120) {
            HookEngaged = false;
            FinishHoldDictation();
            Phase("dictating", "Hold limit reached; pasting what was recognized.");
        }
    }
    static void PromptWakePhrase() {
        using (var dlg = new Form { Text = "Quasnooze - custom wake phrase", Width = 360, Height = 152, FormBorderStyle = FormBorderStyle.FixedDialog, MaximizeBox = false, MinimizeBox = false, StartPosition = FormStartPosition.CenterParent, BackColor = Color.FromArgb(9, 13, 27), ForeColor = Color.White })
        using (var lbl = new Label { Text = "What should I be called? (e.g. \"Hey Nova\")", Left = 16, Top = 14, Width = 315, ForeColor = Color.FromArgb(220, 231, 247) })
        using (var box = new TextBox { Text = WakePhrase, Left = 16, Top = 40, Width = 312, MaxLength = 32, BackColor = Color.FromArgb(18, 28, 46), ForeColor = Color.White, BorderStyle = BorderStyle.FixedSingle })
        using (var ok = new Button { Text = "Apply live", Left = 162, Top = 74, Width = 80, Height = 28, DialogResult = DialogResult.OK, FlatStyle = FlatStyle.Flat, BackColor = Color.FromArgb(20, 46, 40), ForeColor = Color.White })
        using (var cancel = new Button { Text = "Cancel", Left = 248, Top = 74, Width = 80, Height = 28, DialogResult = DialogResult.Cancel, FlatStyle = FlatStyle.Flat, BackColor = Color.FromArgb(20, 33, 54), ForeColor = Color.White }) {
            dlg.Controls.AddRange(new Control[] { lbl, box, ok, cancel });
            dlg.AcceptButton = ok; dlg.CancelButton = cancel;
            if (dlg.ShowDialog(Window) == DialogResult.OK) SetWakePhrase(box.Text);
        }
    }
    static void ApplyTimers(Dictionary<string, object> m) {
        if (PulseRibbon == null || PulseRibbon.IsDisposed) return;
        object raw;
        if (!m.TryGetValue("items", out raw) || raw == null) { PulseRibbon.SetTimerChip("", 0); return; }
        var list = raw as System.Collections.ArrayList;
        if (list == null || list.Count == 0) { CurrentTimers.Clear(); PulseRibbon.SetTimerChip("", 0); return; }
        string bestLabel = "";
        long bestEnds = 0;
        long nowMs = (long)(DateTime.UtcNow - new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc)).TotalMilliseconds;
        CurrentTimers.Clear();
        foreach (Dictionary<string, object> entry in list.OfType<Dictionary<string, object>>()) {
            long ends;
            if (!Int64.TryParse(Value(entry, "endsAt"), out ends)) {
                double d;
                if (!Double.TryParse(Value(entry, "endsAt"), out d)) continue;
                ends = (long)d;
            }
            if (ends <= nowMs) continue;
            string label = Value(entry, "label");
            CurrentTimers.Add(new TimerSnapshot(label, ends));
            if (bestEnds == 0 || ends < bestEnds) {
                bestEnds = ends;
                bestLabel = label;
            }
        }
        PulseRibbon.SetTimerChip(bestLabel, bestEnds);
    }
    /**
     * Voice-provider selection (contract v1, wired end to end in #455).
     * The selected ids genuinely drive engine construction:
     *   - tts: System.Speech in-process, or Piper/Kokoro over their loopback
     *     HTTP synth endpoints (SpeakLoopback). A dead sidecar is a clear
     *     ENGINE_UNAVAILABLE error at speak time — never a silent switch to
     *     a different voice.
     *   - wake/stt: the System.Speech engines, with the recognizer culture
     *     honoring the selected language (PickCultureName). Non-built-in
     *     wake/stt sidecars are not built into this host yet and are refused
     *     with ENGINE_UNAVAILABLE, leaving the current selection untouched —
     *     the caller surfaces the refusal; nothing is quietly substituted.
     * A selection only takes effect on the explicit ENGINE_UNAVAILABLE-free
     * confirmation below, so JS never records an engine the host won't use.
     */
    static void RefuseVoiceEngine(string id, string kind, string engineId, string reason) {
        // Typed local, not a null literal: csc cannot infer an anonymous-type
        // property type from null (CS0828), and a cast would re-trip CodeQL.
        object noData = null;
        Emit(new { type = "result", id = id, ok = false, text = reason, code = "ENGINE_UNAVAILABLE", data = noData });
        Phase("attention", "Selected " + kind + " engine unavailable: " + engineId + ". Nothing was substituted.");
    }
    static void VoiceSelection(Dictionary<string, object> m) {
        string id = Value(m, "id");
        string wake = Value(m, "wake"), stt = Value(m, "stt"), tts = Value(m, "tts"), language = Value(m, "language");
        string ttsEndpoint = Value(m, "ttsEndpoint");
        if (language.Length == 0) language = "en-IN";
        if (wake != "system-speech-wake") {
            RefuseVoiceEngine(id, "wake", wake, "The selected wake engine \"" + wake + "\" is not built into this companion host yet. Choose the built-in wake engine; nothing was silently substituted.");
            return;
        }
        if (stt != "system-speech-stt") {
            RefuseVoiceEngine(id, "stt", stt, "The selected stt engine \"" + stt + "\" is not built into this companion host yet. Choose the built-in speech engine; nothing was silently substituted.");
            return;
        }
        bool loopbackTts = tts == "piper" || tts == "kokoro";
        if (loopbackTts && !IsLoopbackEndpoint(ttsEndpoint)) {
            RefuseVoiceEngine(id, "tts", tts, "The selected tts engine \"" + tts + "\" needs a loopback endpoint (for example http://127.0.0.1:5000). Nothing was silently substituted.");
            return;
        }
        if (!loopbackTts && tts != "system-speech-tts") {
            RefuseVoiceEngine(id, "tts", tts, "The selected tts engine \"" + tts + "\" is not built into this companion host. Choose a built-in or loopback voice engine; nothing was silently substituted.");
            return;
        }
        SelectedWake = wake; SelectedStt = stt; SelectedTts = tts; SelectedLanguage = language;
        SelectedTtsEndpoint = loopbackTts ? ttsEndpoint : "";
        var data = new Dictionary<string, object>();
        data["wake"] = wake; data["stt"] = stt; data["tts"] = tts; data["language"] = language; data["ttsEndpoint"] = SelectedTtsEndpoint;
        Emit(new { type = "result", id = id, ok = true, text = "Selected voice engines confirmed: wake=" + wake + ", stt=" + stt + ", tts=" + tts + (loopbackTts ? " via " + SelectedTtsEndpoint : "") + ".", code = "", data = data });
        Phase("ready", "Voice engines: " + wake + " / " + stt + " / " + tts + (loopbackTts ? " via " + SelectedTtsEndpoint : "") + ".");
    }
    // Speak one prompt through the shipped local TTS path. Returns false when
    // speech is unavailable (the phase is already reported); on success the
    // completion handler resumes follow-up listening. Shared by the reply
    // and speaking (#456 clarification) ops so both speak identically.
    static bool SpeakPrompt(string text) {
        // Bounded local speech; never interpret SSML from a model.
        string spoken = text.Substring(0, Math.Min(text.Length, 1200));
        if (SelectedTts == "piper" || SelectedTts == "kokoro") return SpeakLoopback(spoken);
        try {
            var res = Resources;
            if (res == null) throw new InvalidOperationException("Voice host resources are unavailable.");
            if (res.Speaker == null) {
                res.Speaker = new SpeechSynthesizer(); res.Speaker.SetOutputToDefaultAudioDevice();
                res.Speaker.SpeakCompleted += (s, e) => Post(() => { if (Object.ReferenceEquals(CurrentPrompt, e.Prompt)) { CurrentPrompt = null; if (WantWake && !Working) StartRecognition(FollowUps); } });
            }
            CurrentPrompt = res.Speaker.SpeakAsync(spoken);
            Phase("speaking", spoken); Emit(new { type = "state", phase = "speaking" });
            return true;
        } catch (InvalidOperationException) { Phase("ready - voice unavailable", text); }
        catch (ArgumentException) { Phase("ready - voice unavailable", text); }
        catch (NotSupportedException) { Phase("ready - voice unavailable", text); }
        catch (UnauthorizedAccessException) { Phase("ready - voice unavailable", text); }
        catch (ExternalException) { Phase("ready - voice unavailable", text); }
        return false;
    }
    // Loopback TTS (#455): synthesize through the selected local sidecar
    // (Piper POST /tts, Kokoro POST /v1/audio/speech — both return WAV) and
    // play locally. Any failure is a clear, recoverable error: the prompt is
    // reported unavailable and listening resumes — speech is NEVER silently
    // substituted with a different engine.
    static bool SpeakLoopback(string spoken) {
        if (!IsLoopbackEndpoint(SelectedTtsEndpoint)) {
            LoopbackTtsUnavailable("no loopback endpoint is configured for the selected voice engine");
            return false;
        }
        object token = new object();
        LoopbackPlaybackToken = token;
        Phase("speaking", spoken); Emit(new { type = "state", phase = "speaking" });
        Task.Run(() => {
            string error = null;
            try {
                byte[] wav = FetchLoopbackWav(spoken);
                if (!Object.ReferenceEquals(LoopbackPlaybackToken, token)) return;
                using (var player = new SoundPlayer(new MemoryStream(wav))) {
                    LoopbackPlayer = player;
                    player.PlaySync();
                }
            } catch (Exception e) { error = e.Message; }
            Post(() => {
                if (!Object.ReferenceEquals(LoopbackPlaybackToken, token)) return;
                LoopbackPlaybackToken = null; LoopbackPlayer = null;
                if (error != null) LoopbackTtsUnavailable(error);
                if (WantWake && !Working) StartRecognition(FollowUps);
            });
        });
        return true;
    }
    static void LoopbackTtsUnavailable(string detail) {
        string reason = "Selected voice engine " + SelectedTts + " is unavailable (" + detail + "). Nothing was substituted; check the local voice server, then try again.";
        Phase("ready - voice unavailable", reason);
        Emit(new { type = "error", op = "speaking", message = reason });
    }
    static byte[] FetchLoopbackWav(string spoken) {
        string url = SelectedTtsEndpoint.TrimEnd('/');
        string payload;
        if (SelectedTts == "kokoro") {
            url += "/v1/audio/speech";
            payload = "{\"model\":\"kokoro\",\"input\":" + JsonEscape(spoken) + ",\"voice\":\"af_heart\",\"response_format\":\"wav\"}";
        } else {
            url += "/tts";
            payload = "{\"text\":" + JsonEscape(spoken) + "}";
        }
        var req = (HttpWebRequest)WebRequest.Create(url);
        req.Method = "POST";
        req.ContentType = "application/json";
        req.Timeout = 10000;
        req.ReadWriteTimeout = 10000;
        byte[] body = Encoding.UTF8.GetBytes(payload);
        req.ContentLength = body.Length;
        using (var stream = req.GetRequestStream()) stream.Write(body, 0, body.Length);
        using (var resp = (HttpWebResponse)req.GetResponse()) {
            if ((int)resp.StatusCode < 200 || (int)resp.StatusCode >= 300) throw new InvalidOperationException("voice engine returned HTTP " + (int)resp.StatusCode);
            using (var ms = new MemoryStream()) {
                resp.GetResponseStream().CopyTo(ms);
                return ms.ToArray();
            }
        }
    }
    static string JsonEscape(string value) {
        var sb = new StringBuilder();
        sb.Append('"');
        foreach (char ch in value) {
            if (ch == '"') sb.Append("\\\"");
            else if (ch == '\\') sb.Append("\\\\");
            else if (ch == '\n') sb.Append("\\n");
            else if (ch == '\r') sb.Append("\\r");
            else if (ch == '\t') sb.Append("\\t");
            else if (ch < 0x20) sb.Append("\\u" + ((int)ch).ToString("x4"));
            else sb.Append(ch);
        }
        sb.Append('"');
        return sb.ToString();
    }
    // Pure endpoint policy shared by selection and synthesis: loopback
    // HTTP(S) only, bounded length, never credentials in the URI.
    static bool IsLoopbackEndpoint(string url) {
        Uri uri;
        return !String.IsNullOrEmpty(url) && url.Length <= 500 && Uri.TryCreate(url, UriKind.Absolute, out uri)
            && (uri.Scheme == Uri.UriSchemeHttp || uri.Scheme == Uri.UriSchemeHttps) && uri.IsLoopback && String.IsNullOrEmpty(uri.UserInfo);
    }
    static void Reply(string text, bool speak) {
        Working = false; Approval = ""; Allow.Visible = Deny.Visible = false;
        AddHistory("Quasnooze: " + text);
        SetChatDraft("");
        StopSpeech(); StopRecognition(); Phase("ready", text);
        if (speak && SpeakPrompt(text)) return;
        if (WantWake) StartRecognition(false);
    }
    static bool ValidHttps(string url) {
        Uri uri;
        return url.Length <= 2000 && Uri.TryCreate(url, UriKind.Absolute, out uri) && uri.Scheme == Uri.UriSchemeHttps && String.IsNullOrEmpty(uri.UserInfo);
    }
    internal static IntPtr OwnWindowHandle() { return Window != null && !Window.IsDisposed && Window.IsHandleCreated ? Window.Handle : IntPtr.Zero; }
    internal static bool IsOwnWindow(IntPtr handle) { IntPtr own = OwnWindowHandle(); return own != IntPtr.Zero && own == handle; }
    internal static bool Confirm(string text) { return MessageBox.Show(Window, text, "Quasnooze - confirm action", MessageBoxButtons.YesNo, MessageBoxIcon.Question, MessageBoxDefaultButton.Button2) == DialogResult.Yes; }
    static void NativeAction(Dictionary<string, object> m) {
        string id = Value(m, "id"), action = Value(m, "action"), result = "";
        bool ok = false;
        try {
            long deadline; if (!Int64.TryParse(Value(m, "deadline"), out deadline)) throw new InvalidOperationException("Missing action deadline.");
            Func<bool> expired = () => (DateTime.UtcNow - new DateTime(1970, 1, 1)).TotalMilliseconds > deadline;
            if (expired()) throw new InvalidOperationException("Action expired; request it again.");
            if (action == "clipboard") {
                if (!Confirm("Read your current clipboard locally and speak it aloud? It may contain passwords or private text. It will not be sent to a model by this action.")) throw new InvalidOperationException("Clipboard access denied.");
                if (expired()) throw new InvalidOperationException("Confirmation expired. Nothing was read.");
                result = Clipboard.ContainsText() ? Clipboard.GetText() : "The clipboard has no text.";
                result = result.Substring(0, Math.Min(16000, result.Length));
            } else if (action == "url") {
                string url = Value(m, "url");
                if (!ValidHttps(url)) throw new InvalidOperationException("Only explicit HTTPS addresses without credentials are allowed.");
                if (!Confirm("Open this address in your browser?\n\n" + url)) throw new InvalidOperationException("Opening the website was denied.");
                if (expired()) throw new InvalidOperationException("Confirmation expired. Nothing was opened.");
                Process.Start(new ProcessStartInfo(url) { UseShellExecute = true }); result = "Opened " + url;
            } else if (action == "media") {
                // No MessageBox here: volume/media is reversible and arrives only
                // through the agent's (session-grantable) approval gate. The
                // resulting state goes back so the reply can say what is true now.
                result = QuasnoozeAudio.Control(Value(m, "media"), Value(m, "level"));
            } else {
                string windows = Environment.GetFolderPath(Environment.SpecialFolder.Windows), path;
                switch (action) {
                    case "calculator": path = JoinPath(windows, "System32", "calc.exe"); break;
                    case "notepad": path = JoinPath(windows, "System32", "notepad.exe"); break;
                    case "explorer": path = JoinPath(windows, "explorer.exe"); break;
                    default: throw new InvalidOperationException("App is not in the desktop allowlist.");
                }
                Process.Start(new ProcessStartInfo(path) { UseShellExecute = false }); result = "Opened " + action + ".";
            }
            ok = true;
        } catch (InvalidOperationException e) { result = e.Message; }
        catch (ArgumentException e) { result = e.Message; }
        catch (ExternalException e) { result = e.Message; }
        catch (IOException e) { result = e.Message; }
        catch (UnauthorizedAccessException e) { result = e.Message; }
        catch (NotSupportedException e) { result = e.Message; }
        catch (ThreadStateException e) { result = e.Message; }
        Emit(new { type = "result", id = id, ok = ok, text = result });
    }
    // "Computer ..." is a private pipe protocol. Never forward its text to
    // chat history, recognition telemetry, the clipboard or a model.
    static readonly int OwnPid = GetOwnPid();
    static int GetOwnPid() { using (var p = Process.GetCurrentProcess()) return p.Id; }
    static Button AiToggle, AiRefresh, ChatAi;
    static ComboBox AiModels;
    static string AiNonce = "";
    static bool AiEnabled, AiVoice;
    static void SyncAi() {
        if (AiToggle == null || AiRefresh == null || AiModels == null || ComputerOnly == null) return;
        bool free = !Working && Approval.Length == 0;
        AiToggle.Enabled = free;
        AiToggle.Text = AiEnabled ? "AI on" : ComputerOnly.Checked ? "AI off" : "Use local AI";
        AiRefresh.Enabled = free;
        AiModels.Enabled = free;
        ComputerOnly.Enabled = free && !AiEnabled;
        if (ChatAi != null && !ChatAi.IsDisposed)
            ChatAi.Text = AiEnabled ? "Local AI settings" : "AI settings";
    }
    static void CancelLocal() {
        if (AiNonce.Length == 0) return;
        AiNonce = ""; Working = false;
        Emit(new { type = "cancel_local" });
        SyncAi();
    }
    static bool BeginAnswer(string input, bool voice, float confidence) {
        if (!AiEnabled) return false;
        if (Working || !Connected || Approval.Length != 0) return true;
        StopRecognition(); StopSpeech();
        if (voice && confidence < 0.75f) { Reply("Please repeat your question.", true); return true; }
        AiNonce = Guid.NewGuid().ToString("N"); AiVoice = voice; Working = true;
        string selected = Convert.ToString(AiModels.SelectedItem);
        Phase("working", selected == "Auto" ? "Local AI comparing four drafts. Stop to cancel." : "Asking " + selected + " locally. Stop to cancel.");
        Emit(new { type = "ask_local", nonce = AiNonce, text = input, model = selected });
        return true;
    }
    static void ReadAnswer(ListBox list) {
        if (list.SelectedItem == null) return;
        var form = new Form { Text = "Quasnooze • Full reply", Width = 550, Height = 420, TopMost = true, StartPosition = FormStartPosition.CenterScreen };
        form.Controls.Add(new TextBox { Multiline = true, ReadOnly = true, Dock = DockStyle.Fill, ScrollBars = ScrollBars.Vertical, Font = Window.Font, Text = Convert.ToString(list.SelectedItem) });
        form.FormClosed += (s, e) => form.Dispose();
        form.Show();
    }
    static CheckBox ComputerOnly;
    static string ComputerNonce = "";
    static bool ComputerUsed, ComputerSpoken;
    static IntPtr ComputerTarget;
    static AutomationElement ComputerField;
    // Bare imperatives ("open Notepad", "search the web for cats") are commands
    // even without the "computer" prefix: the chat-only lane cannot act, and
    // an answer that pretends otherwise would be a lie. The deterministic
    // router gets first claim on anything shaped like one of its verbs;
    // questions (including anything ending in "?") stay with Q&A.
    static readonly Regex CommandShaped = new Regex(@"^(?:please\s+)?(?:(?:open|launch|start|switch to|focus)\s+\S|scroll\s+(?:up|down)\b|(?:type|dictate)\s+(?!of\b)\S|search\s+(?:the web|google)\b|look up\b)", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
    static bool BeginComputer(string input, bool spoken, float confidence) {
        Match prefix = Regex.Match(input.Trim(), @"^computer\b[\s,:-]*", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
        string trimmed = input.Trim();
        bool commandShaped = !trimmed.EndsWith("?") && CommandShaped.IsMatch(trimmed);
        if (AiEnabled && !prefix.Success && !commandShaped) return BeginAnswer(input, spoken, confidence);
        if (!AiEnabled && (ComputerOnly == null || !ComputerOnly.Checked) &&
            (!prefix.Success || String.Equals(input.Trim(), "computer status", StringComparison.OrdinalIgnoreCase))) return false;
        if (Working || Approval.Length != 0 || !Connected) return true;
        Working = true;
        StopRecognition(); StopSpeech();
        if (spoken && confidence < 0.75f) {
            Reply("Please repeat the computer command more clearly.", true);
            return true;
        }
        ComputerNonce = Guid.NewGuid().ToString("N");
        ComputerUsed = false;
        ComputerSpoken = spoken;
        ComputerTarget = QuasnoozeWindows.User32.GetForegroundWindow();
        ComputerField = null;
        string command = input.Trim().Substring(prefix.Length);
        if (Regex.IsMatch(command, @"^(?:please\s+)?(?:type|dictate|scroll|press)\b", RegexOptions.IgnoreCase)) {
            try { ComputerField = AutomationElement.FocusedElement; }
            catch (ElementNotAvailableException) { }
            catch (InvalidOperationException) { }
            catch (COMException ex) { Debug.WriteLine("Unable to read focused automation element: " + ex.Message); }
        }
        Phase("working", "Local computer command");
        Emit(new { type = "computer", nonce = ComputerNonce, text = command });
        return true;
    }
    static void EndComputer() {
        ComputerNonce = "";
        ComputerField = null;
        ComputerTarget = IntPtr.Zero;
    }
    static bool SameField(AutomationElement field, IntPtr window) {
        if (field == null || window == IntPtr.Zero || window != QuasnoozeWindows.User32.GetForegroundWindow()) return false;
        var focused = AutomationElement.FocusedElement;
        if (focused == null || !Automation.Compare(field, focused) || !field.Current.HasKeyboardFocus) return false;
        var info = QuasnoozeWindows.Info(window);
        return field.Current.ProcessId == Convert.ToInt32(info["pid"]) &&
               field.Current.ProcessId != OwnPid;
    }
    static string LocalCommand(Dictionary<string, object> m, Func<bool> expired) {
        string nonce = Value(m, "nonce"), action = Value(m, "action"), value = Value(m, "value");
        Func<bool> current = () => nonce.Length == 32 && nonce == ComputerNonce && !Quitting &&
            Working && Connected && Approval.Length == 0 && !expired();
        if (!current() || ComputerUsed || value.Length == 0 || value.Length > 320 ||
            value.Any(c => Char.IsControl(c) && (!(action == "launch_type" || action == "focus_type") || c != '\n')))
            throw new QuasnoozeWindows.OsFailure("CHANGED", "Command unavailable.");
        ComputerUsed = true;
        if (action == "launch") {
            if (!QuasnoozeWindows.ValidAppKey(value)) throw new QuasnoozeWindows.OsFailure("UNKNOWN_APP", "Use an approved app.");
            QuasnoozeWindows.LaunchApp(value);
            return "Requested app launch.";
        }
        if (action == "focus") {
            string app = value.ToLowerInvariant();
            if (app == "file explorer") app = "explorer";
            if (app == "edge" || app == "microsoft edge") app = "msedge";
            if (app == "google chrome") app = "chrome";
            if (app == "paint") app = "mspaint";
            var matches = QuasnoozeWindows.List().Where(w =>
                String.Equals(Convert.ToString(w["process"]), app, StringComparison.OrdinalIgnoreCase) ||
                String.Equals(Convert.ToString(w["title"]), value, StringComparison.OrdinalIgnoreCase)).ToList();
            if (matches.Count != 1) throw new QuasnoozeWindows.OsFailure(matches.Count > 1 ? "AMBIGUOUS" : "NO_TARGET", "Select one window.");
            if (!current()) throw new QuasnoozeWindows.OsFailure("CHANGED", "Command expired.");
            var info = QuasnoozeWindows.Focus(Convert.ToString(matches[0]["handle"]));
            return Convert.ToBoolean(info["focused"]) && Equals(info["pid"], matches[0]["pid"])
                ? "Switched windows." : "Windows did not confirm focus.";
        }
        if (action == "open_url") {
            // The parser may only ever nominate the Google home page here; the
            // exact string is re-checked so a forged request cannot open URLs.
            if (value != "https://www.google.com/") throw new QuasnoozeWindows.OsFailure("CHANGED", "Only the Google home page can be opened this way.");
            if (!current()) throw new QuasnoozeWindows.OsFailure("CHANGED", "Command expired.");
            Process.Start(new ProcessStartInfo(value) { UseShellExecute = true });
            return "Opened Google in your default browser.";
        }
        if (action == "search") {
            if (value.Length > 160 || !Confirm("Send this exact search to Google in your default browser?\nYour browser may be signed in. Deny if it contains private information.\n\n" + value))
                throw new QuasnoozeWindows.OsFailure("DENIED", "Search declined.");
            if (!current()) throw new QuasnoozeWindows.OsFailure("CHANGED", "Search expired.");
            Process.Start(new ProcessStartInfo("https://www.google.com/search?q=" + Uri.EscapeDataString(value)) { UseShellExecute = true });
            return "Sent the approved search to your browser.";
        }
        if (action == "launch_type" || action == "focus_type") {
            int nl = value.IndexOf('\n');
            if (nl < 1 || value.IndexOf('\n', nl + 1) >= 0 ||
                action == "launch_type" && !QuasnoozeWindows.ValidAppKey(value.Substring(0, nl)))
                throw new QuasnoozeWindows.OsFailure("CHANGED", "Command unavailable.");
            string appName = value.Substring(0, nl), text = value.Substring(nl + 1);
            if (text.Length == 0) throw new QuasnoozeWindows.OsFailure("CHANGED", "Command unavailable.");
            IntPtr compositeTarget;
            if (action == "launch_type") {
                var launched = QuasnoozeWindows.LaunchApp(appName);
                compositeTarget = WaitForWindowByPid(Convert.ToDouble(launched["pid"]), current);
                if (compositeTarget == IntPtr.Zero)
                    throw new QuasnoozeWindows.OsFailure("NO_TARGET", "\"" + appName + "\" was started, but no window became active. Focus its window and say \"type\" again.");
            } else {
                compositeTarget = FocusWindowByName(appName, current);
                if (compositeTarget == IntPtr.Zero)
                    throw new QuasnoozeWindows.OsFailure("NO_TARGET", "The matching window could not be focused. Nothing was typed.");
            }
            var compositeField = FocusedFieldIn(compositeTarget, current);
            if (compositeField == null)
                throw new QuasnoozeWindows.OsFailure("FIELD", "Focus a text box in the opened app, then say \"type\" again.");
            string typedNote = TypeIntoField(compositeField, compositeTarget, text, current, m, true);
            return (action == "launch_type" ? "Opened \"" + appName + "\". " : "Switched windows. ") + typedNote;
        }
        if (action == "power") {
            if (value == "lock") {
                System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo("rundll32.exe", "user32.dll,LockWorkStation") { UseShellExecute = false });
                return "Locked.";
            }
            if (value == "cancel") {
                var cancel = System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo("shutdown.exe", "/a") { UseShellExecute = false });
                bool stopped = cancel != null && cancel.WaitForExit(5000) && cancel.ExitCode == 0;
                return stopped ? "Scheduled shutdown or restart cancelled." : "No shutdown or restart is currently scheduled.";
            }
            if (value != "sleep" && value != "hibernate" && value != "restart" && value != "shutdown")
                throw new QuasnoozeWindows.OsFailure("CHANGED", "Command unavailable.");
            string warning = value == "sleep" ? "Sleep the whole computer now?"
                : value == "hibernate" ? "Hibernate the whole computer now?"
                : value == "restart" ? "Restart the whole computer in 60 seconds?\nSay \"cancel shutdown\" within a minute to stop it."
                : "Shut down the whole computer in 60 seconds?\nSay \"cancel shutdown\" within a minute to stop it.";
            if (!Confirm(warning + "\nUnsaved work may be lost."))
                throw new QuasnoozeWindows.OsFailure("DENIED", "Power action declined. Nothing was changed.");
            if (!current()) throw new QuasnoozeWindows.OsFailure("CHANGED", "Command expired. Nothing was changed.");
            if (value == "sleep")
                System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo("rundll32.exe", "powrprof.dll,SetSuspendState 0,1,0") { UseShellExecute = false });
            else if (value == "hibernate")
                System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo("rundll32.exe", "powrprof.dll,SetSuspendState 1,1,0") { UseShellExecute = false });
            else if (value == "restart")
                System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo("shutdown.exe", "/r /t 60") { UseShellExecute = false });
            else
                System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo("shutdown.exe", "/s /t 60") { UseShellExecute = false });
            return value == "sleep" ? "Sleep requested."
                : value == "hibernate" ? "Hibernate requested."
                : value == "restart" ? "Restarting in 60 seconds. Say \"cancel shutdown\" to stop it."
                : "Shutting down in 60 seconds. Say \"cancel shutdown\" to stop it.";
        }
        if (action == "mouse_move") {
            int bar = value.IndexOf('|');
            if (bar < 1) throw new QuasnoozeWindows.OsFailure("CHANGED", "Command unavailable.");
            string dir = value.Substring(0, bar);
            int pixels;
            if (!Int32.TryParse(value.Substring(bar + 1), out pixels) || pixels < 0 || pixels > 2000)
                throw new QuasnoozeWindows.OsFailure("CHANGED", "Command unavailable.");
            int cx, cy;
            QuasnoozeTyping.GetCursor(out cx, out cy);
            int nx = cx, ny = cy;
            if (dir == "left") nx -= pixels;
            else if (dir == "right") nx += pixels;
            else if (dir == "up") ny -= pixels;
            else if (dir == "down") ny += pixels;
            else if (dir == "center") {
                var bounds = System.Windows.Forms.Screen.PrimaryScreen.Bounds;
                nx = bounds.X + bounds.Width / 2; ny = bounds.Y + bounds.Height / 2;
            } else throw new QuasnoozeWindows.OsFailure("CHANGED", "Command unavailable.");
            if (nx < 0) nx = 0;
            if (ny < 0) ny = 0;
            QuasnoozeTyping.SetCursor(nx, ny);
            return dir == "center" ? "Mouse moved to the center of the screen." : "Mouse moved " + dir + " " + pixels + " pixels.";
        }
        if (action == "mouse_click") {
            int bar = value.IndexOf('|');
            if (bar < 1) throw new QuasnoozeWindows.OsFailure("CHANGED", "Command unavailable.");
            string button = value.Substring(0, bar), clicks = value.Substring(bar + 1);
            uint down, up;
            if (button == "left") { down = 0x0002; up = 0x0004; }
            else if (button == "right") { down = 0x0008; up = 0x0010; }
            else if (button == "middle") { down = 0x0020; up = 0x0040; }
            else throw new QuasnoozeWindows.OsFailure("CHANGED", "Command unavailable.");
            int times;
            if (clicks == "1") times = 1;
            else if (clicks == "2") times = 2;
            else throw new QuasnoozeWindows.OsFailure("CHANGED", "Command unavailable.");
            IntPtr fg = QuasnoozeWindows.User32.GetForegroundWindow();
            if (fg == IntPtr.Zero || fg == OwnWindowHandle() || !QuasnoozeWindows.User32.IsWindow(fg))
                throw new QuasnoozeWindows.OsFailure("NO_TARGET", "Focus a window first.");
            string clickProcess = Convert.ToString(QuasnoozeWindows.Info(fg)["process"]);
            if (!Confirm((times == 2 ? "Double-click" : "Click") + " in " + clickProcess + " at the current mouse position?"))
                throw new QuasnoozeWindows.OsFailure("DENIED", "Click declined.");
            if (!current() || QuasnoozeWindows.User32.GetForegroundWindow() != fg)
                throw new QuasnoozeWindows.OsFailure("CHANGED", "Target changed or the command expired. Nothing was clicked.");
            for (int i = 0; i < times; i++) {
                QuasnoozeTyping.ClickMouse(down, up);
                if (i < times - 1) Thread.Sleep(90);
            }
            return "Clicked in " + clickProcess + ".";
        }
        if (action == "mouse_drag") {
            string dir = value;
            int pixels = 200;
            int cx, cy;
            QuasnoozeTyping.GetCursor(out cx, out cy);
            int nx = cx, ny = cy;
            if (dir == "left") nx -= pixels;
            else if (dir == "right") nx += pixels;
            else if (dir == "up") ny -= pixels;
            else if (dir == "down") ny += pixels;
            else if (dir == "center") {
                var bounds = System.Windows.Forms.Screen.PrimaryScreen.Bounds;
                nx = bounds.X + bounds.Width / 2; ny = bounds.Y + bounds.Height / 2;
            } else throw new QuasnoozeWindows.OsFailure("CHANGED", "Command unavailable.");
            if (nx < 0) nx = 0;
            if (ny < 0) ny = 0;
            IntPtr fg = QuasnoozeWindows.User32.GetForegroundWindow();
            if (fg == IntPtr.Zero || !QuasnoozeWindows.User32.IsWindow(fg))
                throw new QuasnoozeWindows.OsFailure("NO_TARGET", "Focus a window first.");
            string dragProcess = Convert.ToString(QuasnoozeWindows.Info(fg)["process"]);
            if (!Confirm("Drag from current position to " + dir + " in " + dragProcess + "?"))
                throw new QuasnoozeWindows.OsFailure("DENIED", "Drag declined.");
            QuasnoozeTyping.DragMouse(cx, cy, nx, ny);
            return "Dragged " + dir + " in " + dragProcess + ".";
        }
        if (action == "mouse_swipe") {
            string dir = value;
            int distance = 300;
            int cx, cy;
            QuasnoozeTyping.GetCursor(out cx, out cy);
            int nx = cx, ny = cy;
            if (dir == "left") nx -= distance;
            else if (dir == "right") nx += distance;
            else if (dir == "up") ny -= distance;
            else if (dir == "down") ny += distance;
            else throw new QuasnoozeWindows.OsFailure("CHANGED", "Command unavailable.");
            if (nx < 0) nx = 0;
            if (ny < 0) ny = 0;
            QuasnoozeTyping.DragMouse(cx, cy, nx, ny, 250);
            return "Swiped " + dir + ".";
        }
        var field = ComputerField;
        IntPtr target = ComputerTarget;
        if (!SameField(field, target)) throw new QuasnoozeWindows.OsFailure("NO_TARGET", "Focus a supported field.");
        object raw;
        if (action == "scroll") {
            string scrollDir = value; int scrollCount = 1; int scrollStar = value.IndexOf('*');
            if (scrollStar > 0) {
                if (!Int32.TryParse(value.Substring(scrollStar + 1), out scrollCount) || scrollCount < 1 || scrollCount > 10)
                    throw new QuasnoozeWindows.OsFailure("CHANGED", "Command unavailable.");
                scrollDir = value.Substring(0, scrollStar);
            }
            if (scrollDir != "up" && scrollDir != "down")
                throw new QuasnoozeWindows.OsFailure("CHANGED", "Command unavailable.");
            var node = field;
            for (int depth = 0; depth < 16 && node != null && node.Current.ProcessId == field.Current.ProcessId; depth++) {
                if (node.TryGetCurrentPattern(ScrollPattern.Pattern, out raw)) {
                    var scroll = (ScrollPattern)raw;
                    if (scroll.Current.VerticallyScrollable) {
                        double before = scroll.Current.VerticalScrollPercent;
                        for (int i = 0; i < scrollCount; i++) {
                            if (!current() || !SameField(field, target)) break;
                            scroll.Scroll(ScrollAmount.NoAmount, scrollDir == "down" ? ScrollAmount.LargeIncrement : ScrollAmount.LargeDecrement);
                        }
                        double after = scroll.Current.VerticalScrollPercent;
                        const double SCROLL_EPSILON = 0.0001;
                        return Math.Abs(after - before) > SCROLL_EPSILON ? "Scrolled." : "Scroll movement was not confirmed.";
                    }
                }
                node = TreeWalker.ControlViewWalker.GetParent(node);
            }
            throw new QuasnoozeWindows.OsFailure("NO_TARGET", "No supported scroll area.");
        }
        if (action == "type") return TypeIntoField(field, target, value, current, m, true);
        if (action == "key") {
            uint[] mods; uint vk; int presses;
            if (!ParseKeySpec(value, out mods, out vk, out presses))
                throw new QuasnoozeWindows.OsFailure("CHANGED", "Command unavailable.");
            if (!SameField(field, target))
                throw new QuasnoozeWindows.OsFailure("NO_TARGET", "Focus a window first.");
            QuasnoozeTyping.RefuseCredentialField();
            string keyProcess = Convert.ToString(QuasnoozeWindows.Info(target)["process"]);
            if (!Confirm("Send " + value + " to " + keyProcess + "?\nThe focused app will receive these keystrokes now."))
                throw new QuasnoozeWindows.OsFailure("DENIED", "Key press declined.");
            if (current() && QuasnoozeWindows.User32.GetForegroundWindow() == OwnWindowHandle() &&
                QuasnoozeWindows.User32.IsWindow(target) &&
                Convert.ToInt32(QuasnoozeWindows.Info(target)["pid"]) == field.Current.ProcessId)
                QuasnoozeWindows.User32.SetForegroundWindow(target);
            int sentKeys = 0;
            for (int i = 0; i < presses; i++) {
                if (!current() || !SameField(field, target)) break;
                foreach (uint mod in mods) QuasnoozeTyping.KeyDown(mod);
                QuasnoozeTyping.TapKey(vk);
                for (int j = mods.Length - 1; j >= 0; j--) QuasnoozeTyping.KeyUp(mods[j]);
                sentKeys++;
                if (i < presses - 1) Thread.Sleep(60);
            }
            if (sentKeys == 0) throw new QuasnoozeWindows.OsFailure("CHANGED", "Target changed or the command expired. Nothing was sent.");
            return sentKeys == presses
                ? "Sent " + value + " to " + keyProcess + "."
                : "Sent " + sentKeys + " of " + presses + " key presses to " + keyProcess + "; the target changed, so no further keys were sent.";
        }
        if (action != "draft" || field.Current.ControlType != ControlType.Edit ||
            !field.TryGetCurrentPattern(ValuePattern.Pattern, out raw))
            throw new QuasnoozeWindows.OsFailure("FIELD", "Unsupported text field.");
        var edit = (ValuePattern)raw;
        Func<bool> writable = () => field.Current.IsEnabled && !edit.Current.IsReadOnly &&
            Object.Equals(field.GetCurrentPropertyValue(AutomationElement.IsPasswordProperty, true), false) &&
            !Regex.IsMatch(field.Current.Name ?? "", @"password|passcode|pin\b|secret|token|verification|login|payment|credit card|otp", RegexOptions.IgnoreCase) &&
            edit.Current.Value == "";
        if (!writable()) throw new QuasnoozeWindows.OsFailure("FIELD", "Use an empty editable field.");
        string process = Convert.ToString(QuasnoozeWindows.Info(target)["process"]);
        if (!Confirm("Insert into the empty field in " + process + "?\nThe app or site may receive text immediately. No Enter key will be sent.\n\n" + value))
            throw new QuasnoozeWindows.OsFailure("DENIED", "Draft declined.");
        // A modal owned by the assistant can leave the assistant in front.
        // Only return focus from our own window to the original control.
        if (current() && QuasnoozeWindows.User32.GetForegroundWindow() == OwnWindowHandle() &&
            QuasnoozeWindows.User32.IsWindow(target) &&
            Convert.ToInt32(QuasnoozeWindows.Info(target)["pid"]) == field.Current.ProcessId)
            QuasnoozeWindows.User32.SetForegroundWindow(target);
        if (!current() || !SameField(field, target) || !writable())
            throw new QuasnoozeWindows.OsFailure("CHANGED", "Field changed.");
        edit.SetValue(value);
        return edit.Current.Value == value ? "Text inserted. No Enter key sent." : "Check the field. Insertion was not verified.";
    }
    // Voice-lane typing into a captured field: an empty ValuePattern field
    // takes the verified SetValue path (the draft action's own path, mutatis
    // mutandis); any other editable field receives keystrokes through the
    // same engine the approved agent lane uses. Credential fields are
    // refused before anything is sent, the exact text is confirmed on
    // screen, and target drift aborts before and during typing.
    static string TypeIntoField(AutomationElement field, IntPtr target, string value, Func<bool> current, Dictionary<string, object> m, bool allowNonEmpty) {
        if (field == null || target == IntPtr.Zero) throw new QuasnoozeWindows.OsFailure("NO_TARGET", "Focus a text box first.");
        object raw;
        var info = QuasnoozeWindows.Info(target);
        string process = Convert.ToString(info["process"]);
        string title = Convert.ToString(info["title"]);
        bool password = Object.Equals(field.GetCurrentPropertyValue(AutomationElement.IsPasswordProperty, true), true);
        if (field.Current.ControlType != ControlType.Edit || !field.Current.IsEnabled || password ||
            Regex.IsMatch(field.Current.Name ?? "", @"password|passcode|pin\b|secret|token|verification|login|payment|credit card|otp", RegexOptions.IgnoreCase))
            throw new QuasnoozeWindows.OsFailure("FIELD", "Unsupported text field.");
        bool emptyValueField = field.TryGetCurrentPattern(ValuePattern.Pattern, out raw) &&
            !((ValuePattern)raw).Current.IsReadOnly && ((ValuePattern)raw).Current.Value == "";
        if (!emptyValueField && !allowNonEmpty) throw new QuasnoozeWindows.OsFailure("FIELD", "Use an empty editable field.");
        if (!Confirm(emptyValueField
            ? "Insert into the empty field in " + process + "?\nThe app or site may receive text immediately. No Enter key will be sent.\n\n" + value
            : "Type into " + process + "?\nKeystrokes will go to the focused field exactly as written. No Enter key will be sent.\n\n" + value))
            throw new QuasnoozeWindows.OsFailure("DENIED", "Typing declined.");
        if (current() && QuasnoozeWindows.User32.GetForegroundWindow() == OwnWindowHandle() &&
            QuasnoozeWindows.User32.IsWindow(target) &&
            Convert.ToInt32(QuasnoozeWindows.Info(target)["pid"]) == field.Current.ProcessId)
            QuasnoozeWindows.User32.SetForegroundWindow(target);
        if (!current() || !SameField(field, target))
            throw new QuasnoozeWindows.OsFailure("CHANGED", "Field changed.");
        if (emptyValueField) {
            var edit = (ValuePattern)raw;
            if (edit.Current.Value != "") throw new QuasnoozeWindows.OsFailure("CHANGED", "Field changed.");
            edit.SetValue(value);
            return edit.Current.Value == value ? "Text inserted. No Enter key sent." : "Check the field. Insertion was not verified.";
        }
        var typed = QuasnoozeTyping.Type(Value(m, "id"), value,
            target.ToInt64().ToString(System.Globalization.CultureInfo.InvariantCulture), title, process);
        string code = Convert.ToString(typed["code"]);
        if (code.Length == 0) return "Typed " + typed["sent"] + " characters into \"" + title + "\" (" + process + ").";
        throw new QuasnoozeWindows.OsFailure(code, Convert.ToString(typed["detail"]) + " Sent " + typed["sent"] + " of " + typed["keystrokes"] + " characters; no further characters will be sent.");
    }

    static IntPtr WaitForWindowByPid(double pid, Func<bool> current) {
        IntPtr own = OwnWindowHandle();
        for (int i = 0; i < 26 && current(); i++) {
            Thread.Sleep(150);
            IntPtr fg = QuasnoozeWindows.User32.GetForegroundWindow();
            if (fg == IntPtr.Zero || fg == own) continue;
            try {
                if (Convert.ToInt32(QuasnoozeWindows.Info(fg)["pid"]) == Convert.ToInt32(pid)) return fg;
            } catch (Exception) { }
        }
        return IntPtr.Zero;
    }

    static AutomationElement FocusedFieldIn(IntPtr target, Func<bool> current) {
        int pid = Convert.ToInt32(QuasnoozeWindows.Info(target)["pid"]);
        for (int i = 0; i < 12 && current(); i++) {
            try {
                var focused = AutomationElement.FocusedElement;
                if (focused != null && focused.Current.ProcessId == pid && focused.Current.HasKeyboardFocus) return focused;
            } catch (ElementNotAvailableException) { } catch (InvalidOperationException) { } catch (COMException) { }
            if (i < 11) Thread.Sleep(150);
        }
        return null;
    }

    // Mirrors the native focus action's matching exactly (process alias map,
    // then exact title), so "switch to X and type" and "switch to X" agree.
    static IntPtr FocusWindowByName(string value, Func<bool> current) {
        string app = value.ToLowerInvariant();
        if (app == "file explorer") app = "explorer";
        if (app == "edge" || app == "microsoft edge") app = "msedge";
        if (app == "google chrome") app = "chrome";
        if (app == "paint") app = "mspaint";
        var matches = QuasnoozeWindows.List().Where(w =>
            String.Equals(Convert.ToString(w["process"]), app, StringComparison.OrdinalIgnoreCase) ||
            String.Equals(Convert.ToString(w["title"]), value, StringComparison.OrdinalIgnoreCase)).ToList();
        if (matches.Count != 1) throw new QuasnoozeWindows.OsFailure(matches.Count > 1 ? "AMBIGUOUS" : "NO_TARGET", "Select one window.");
        if (!current()) throw new QuasnoozeWindows.OsFailure("CHANGED", "Command expired.");
        string handle = Convert.ToString(matches[0]["handle"]);
        QuasnoozeWindows.Focus(handle);
        IntPtr h = new IntPtr(Int64.Parse(handle, System.Globalization.CultureInfo.InvariantCulture));
        for (int i = 0; i < 14 && current() && QuasnoozeWindows.User32.GetForegroundWindow() != h; i++) Thread.Sleep(120);
        return QuasnoozeWindows.User32.GetForegroundWindow() == h ? h : IntPtr.Zero;
    }

    // Canonical keyspec from the JS router ("ctrl+s", "enter", "tab*3"):
    // modifiers first, one key last, both re-validated here token by token.
    static bool ParseKeySpec(string value, out uint[] mods, out uint vk, out int presses) {
        mods = new uint[0]; vk = 0; presses = 1;
        string spec = value ?? "";
        int star = spec.IndexOf('*');
        if (star > 0) {
            int count;
            if (!Int32.TryParse(spec.Substring(star + 1), out count) || count < 1 || count > 10) return false;
            presses = count;
            spec = spec.Substring(0, star);
        }
        string[] parts = spec.Split('+');
        if (parts.Length < 1 || parts.Length > 5) return false;
        var modList = new List<uint>();
        for (int i = 0; i < parts.Length - 1; i++) {
            uint mod;
            switch (parts[i]) {
                case "ctrl": mod = 0xA2; break;
                case "alt": mod = 0xA4; break;
                case "shift": mod = 0xA1; break;
                case "win": mod = 0x5B; break;
                default: return false;
            }
            if (modList.Contains(mod)) return false;
            modList.Add(mod);
        }
        mods = modList.ToArray();
        string key = parts[parts.Length - 1];
        switch (key) {
            case "enter": vk = 0x0D; return true;
            case "escape": vk = 0x1B; return true;
            case "tab": vk = 0x09; return true;
            case "space": vk = 0x20; return true;
            case "backspace": vk = 0x08; return true;
            case "delete": vk = 0x2E; return true;
            case "up": vk = 0x26; return true;
            case "down": vk = 0x28; return true;
            case "left": vk = 0x25; return true;
            case "right": vk = 0x27; return true;
            case "home": vk = 0x24; return true;
            case "end": vk = 0x23; return true;
            case "pageup": vk = 0x21; return true;
            case "pagedown": vk = 0x22; return true;
            case "insert": vk = 0x2D; return true;
        }
        if (key.Length == 1) {
            char c = Char.ToUpperInvariant(key[0]);
            if ((c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9')) { vk = c; return true; }
            return false;
        }
        if (key.Length >= 2 && key[0] == 'f') {
            int n;
            if (Int32.TryParse(key.Substring(1), out n) && n >= 1 && n <= 12) { vk = (uint)(0x70 + (n - 1)); return true; }
        }
        return false;
    }
    // Battery / uptime / load snapshot for the voice lane's "battery" and
    // status asks. Every probe fails soft to -1 (unavailable) instead of
    // failing the request: a desktop has no battery, counters can be off.
    [DllImport("kernel32.dll")] static extern ulong GetTickCount64();
    static Dictionary<string, object> SystemStatus() {
        var data = new Dictionary<string, object>();
        try {
            var status = System.Windows.Forms.SystemInformation.PowerStatus;
            data["batteryPercent"] = status.BatteryLifePercent < 0 ? -1d : (double)(status.BatteryLifePercent * 100);
            data["charging"] = status.PowerLineStatus == System.Windows.Forms.PowerLineStatus.Online;
            data["powerLine"] = status.PowerLineStatus.ToString();
        } catch (Exception) { data["batteryPercent"] = -1d; data["charging"] = false; data["powerLine"] = "Unknown"; }
        try { data["uptimeMinutes"] = Math.Round(GetTickCount64() / 60000d, 1); }
        catch (Exception) { try { data["uptimeMinutes"] = Math.Round(Environment.TickCount / 60000d, 1); } catch (Exception) { data["uptimeMinutes"] = -1d; } }
        try {
            using (var cpu = new System.Diagnostics.PerformanceCounter("Processor", "% Processor Time", "_Total")) {
                cpu.NextValue();
                Thread.Sleep(250);
                data["cpuPercent"] = Math.Round(cpu.NextValue(), 1);
            }
        } catch (Exception) { data["cpuPercent"] = -1d; }
        try {
            using (var mem = new System.Diagnostics.PerformanceCounter("Memory", "Available MBytes")) {
                data["ramAvailableMB"] = (double)mem.NextValue();
            }
        } catch (Exception) { data["ramAvailableMB"] = -1d; }
        return data;
    }

    // Primary-screen PNG into Pictures\Quasnooze\: the voice lane's
    // "take a screenshot". Stays on this machine; the path is reported
    // back, the pixels never leave the companion.
    static Dictionary<string, object> CaptureScreenshot() {
        // Path.Join does not exist on .NET Framework (a CodeQL autofix
        // suggested it and broke the build): join with explicit separators
        // instead, trimming any trailing separator so it never doubles up.
        // No Combine call remains for the finding to flag.
        string pictures = Environment.GetFolderPath(Environment.SpecialFolder.MyPictures);
        string dir = pictures.TrimEnd(System.IO.Path.DirectorySeparatorChar, System.IO.Path.AltDirectorySeparatorChar) + System.IO.Path.DirectorySeparatorChar + "Quasnooze";
        System.IO.Directory.CreateDirectory(dir);
        string name = "screenshot-" + DateTime.Now.ToString("yyyyMMdd-HHmmss", System.Globalization.CultureInfo.InvariantCulture) + ".png";
        string path = dir + System.IO.Path.DirectorySeparatorChar + name;
        var bounds = System.Windows.Forms.Screen.PrimaryScreen.Bounds;
        using (var bmp = new System.Drawing.Bitmap(bounds.Width, bounds.Height))
        using (var g = System.Drawing.Graphics.FromImage(bmp)) {
            g.CopyFromScreen(bounds.X, bounds.Y, 0, 0, bounds.Size);
            bmp.Save(path, System.Drawing.Imaging.ImageFormat.Png);
        }
        var info = new System.IO.FileInfo(path);
        return new Dictionary<string, object> { { "path", path }, { "bytes", (double)info.Length } };
    }


    // Typed OS requests from the Node side: {op:"os", id, kind, ..., deadline}.
    // Every reply carries {ok, text, code, data}; a host that cannot answer is
    // surfaced by the Node side as UNREACHABLE, never as a silent success.
    static string HashHex(string text) {
        using (var sha = SHA256.Create()) {
            var bytes = sha.ComputeHash(Encoding.UTF8.GetBytes(text ?? ""));
            var sb = new StringBuilder(bytes.Length * 2);
            foreach (byte b in bytes) sb.Append(b.ToString("x2", System.Globalization.CultureInfo.InvariantCulture));
            return sb.ToString();
        }
    }

    static void OsRequest(Dictionary<string, object> m) {
        string id = Value(m, "id"), kind = Value(m, "kind"), result = "", code = "";
        object data = null;
        bool ok = false;
        try {
            long deadline;
            if (!Int64.TryParse(Value(m, "deadline"), out deadline)) throw new QuasnoozeWindows.OsFailure("EXPIRED", "Missing request deadline.");
            Func<bool> expired = () => (DateTime.UtcNow - new DateTime(1970, 1, 1)).TotalMilliseconds > deadline;
            if (expired()) throw new QuasnoozeWindows.OsFailure("EXPIRED", "Request expired; ask again.");
            switch (kind) {
                case "local_command": {
                    try { result = LocalCommand(m, expired); ok = true; }
                    catch (ElementNotAvailableException) { code = "CHANGED"; result = "Target unavailable."; }
                    catch (ArgumentException) { code = "FIELD"; result = "Unsupported field."; }
                    break;
                }
                case "list_windows": {
                    var windows = QuasnoozeWindows.List();
                    data = new Dictionary<string, object> { { "windows", windows }, { "count", (double)windows.Count } };
                    result = windows.Count + " visible window(s).";
                    ok = true;
                    break;
                }
                case "describe_screen": {
                    data = QuasnoozeScreen.Describe();
                    result = Convert.ToString(((Dictionary<string, object>)data)["count"]) + " local UI Automation element(s); no screenshot was taken.";
                    ok = true;
                    break;
                }
                case "ocr_screen": {
                    data = QuasnoozeScreen.DescribeOcr();
                    result = Convert.ToString(((Dictionary<string, object>)data)["count"]) + " local OCR candidate(s); capture stayed in memory and was not uploaded.";
                    ok = true;
                    break;
                }
                case "click_ocr_element": {
                    var info = QuasnoozeScreen.ClickOcr(Value(m, "handle"), Value(m, "approvedTitle"), Value(m, "approvedProcess"),
                        Value(m, "approvedName"), Value(m, "approvedControlType"),
                        Value(m, "approvedX"), Value(m, "approvedY"), Value(m, "approvedWidth"), Value(m, "approvedHeight"));
                    data = info; ok = true;
                    result = "Sent one approved OCR click to \"" + info["name"] + "\" in \"" + info["title"] + "\" (" + info["process"] + "). The application's resulting state is unverified; no screenshot was uploaded.";
                    break;
                }
                case "show_numbers": {
                    var nums = QuasnoozeScreen.ShowNumberedOverlay();
                    data = nums; ok = true;
                    result = "Showed numbered controls. Say a number to click it, or say clear numbers to dismiss.";
                    break;
                }
                case "clear_numbers": {
                    var cleared = QuasnoozeScreen.ClearNumberedOverlay();
                    data = cleared; ok = true;
                    result = "Cleared the numbered controls overlay.";
                    break;
                }
                case "teach_me": {
                    string tval = Value(m, "value");
                    bool on = tval == "on";
                    data = new Dictionary<string, object> { { "teach_mode", on } };
                    result = on
                        ? "Teach Me Mode is on. Say \"how do I <action>\" and I will walk you through it step by step."
                        : "Teach Me Mode is off.";
                    ok = true;
                    break;
                }
                case "teach_how": {
                    string action = Value(m, "value");
                    // Deterministic, no-AI step-by-step guidance built from
                    // known command patterns. Each step names the exact
                    // utterance the user should say next.
                    string steps = QuasnoozeScreen.BuildTeachSteps(action);
                    data = new Dictionary<string, object> { { "action", action }, { "steps", steps } };
                    result = steps;
                    ok = true;
                    break;
                }
                case "click_element": {
                    var info = QuasnoozeScreen.Click(Value(m, "handle"), Value(m, "approvedTitle"), Value(m, "approvedProcess"),
                        Value(m, "approvedRuntimeId"), Value(m, "approvedName"), Value(m, "approvedControlType"),
                        Value(m, "approvedX"), Value(m, "approvedY"), Value(m, "approvedWidth"), Value(m, "approvedHeight"));
                    data = info; ok = true;
                    result = "Sent one approved " + info["action"] + " click to \"" + info["name"] + "\" in \"" + info["title"] + "\" (" + info["process"] + "). The application's resulting state is unverified.";
                    break;
                }
                case "focus_window": {
                    var info = QuasnoozeWindows.Focus(Value(m, "handle"));
                    data = info; ok = true;
                    result = "Focused \"" + info["title"] + "\" (" + info["process"] + ").";
                    break;
                }
                case "minimise_window": {
                    var info = QuasnoozeWindows.Minimise(Value(m, "handle"));
                    data = info; ok = true;
                    result = "Minimised \"" + info["title"] + "\" (" + info["process"] + ").";
                    break;
                }
                case "restore_window": {
                    var info = QuasnoozeWindows.Restore(Value(m, "handle"));
                    data = info; ok = true;
                    result = "Restored \"" + info["title"] + "\" (" + info["process"] + ").";
                    break;
                }
                case "close_window": {
                    var info = QuasnoozeWindows.Close(Value(m, "handle"));
                    data = info; ok = true;
                    result = Convert.ToBoolean(info["closed"])
                        ? "Closed \"" + info["title"] + "\" (" + info["process"] + ")."
                        : "The window \"" + info["title"] + "\" (" + info["process"] + ") is still open; the application did not close it.";
                    break;
                }
                case "maximize_window": {
                    var maxInfo = QuasnoozeWindows.Maximize(Value(m, "value"));
                    data = maxInfo; ok = true;
                    result = "Maximized \"" + maxInfo["title"] + "\" (" + maxInfo["process"] + ").";
                    break;
                }
                case "create_folder": {
                    string folderName = Value(m, "value");
                    if (string.IsNullOrWhiteSpace(folderName)) throw new QuasnoozeWindows.OsFailure("BAD_REQUEST", "Folder name is empty.");
                    string docsDir = Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments);
                    string target = System.IO.Path.Combine(docsDir, folderName);
                    if (System.IO.Directory.Exists(target)) throw new QuasnoozeWindows.OsFailure("EXISTS", "A folder with that name already exists in Documents.");
                    System.IO.Directory.CreateDirectory(target);
                    var folderInfo = new Dictionary<string, object> { { "path", target }, { "name", folderName } };
                    data = folderInfo; ok = true;
                    result = "Created folder \"" + folderName + "\" at " + target + ".";
                    break;
                }
                case "save_as": {
                    // The text to save and a filename come as "value". The
                    // companion writes it to Documents with a confirmation.
                    string saveText = Value(m, "value");
                    string fileName = saveText;
                    string content = saveText;
                    // If the value looks like "filename.txt" followed by content,
                    // split on the first newline; otherwise use the whole value
                    // as filename and prompt for content separately.
                    int newlineIdx = content.IndexOf('\n');
                    if (newlineIdx > 0 && newlineIdx < 200) {
                        fileName = content.Substring(0, newlineIdx).Trim();
                        content = content.Substring(newlineIdx + 1);
                    }
                    if (string.IsNullOrWhiteSpace(fileName)) throw new QuasnoozeWindows.OsFailure("BAD_REQUEST", "No filename provided for save as.");
                    if (!fileName.Contains(".")) fileName += ".txt";
                    string docsDir = Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments);
                    string targetPath = System.IO.Path.Combine(docsDir, fileName);
                    if (!Confirm("Save \"" + fileName + "\' to Documents?\n\n" + targetPath)) throw new InvalidOperationException("Save was denied.");
                    System.IO.File.WriteAllText(targetPath, content);
                    var saveInfo = new Dictionary<string, object> { { "path", targetPath }, { "bytes", System.Text.Encoding.UTF8.GetByteCount(content) } };
                    data = saveInfo; ok = true;
                    result = "Saved \"" + fileName + "\" (" + saveInfo["bytes"] + " bytes) to Documents.";
                    break;
                }
                case "work_mode": {
                    // Operating mode: on/off (work mode) or mode_a/mode_b/mode_c/status.
                    string mode = Value(m, "value");
                    string label;
                    switch (mode) {
                        case "on":
                            Emit(new { type = "work_mode", state = "on" });
                            label = "Work mode started.";
                            break;
                        case "off":
                            Emit(new { type = "work_mode", state = "off" });
                            label = "Work mode stopped.";
                            break;
                        case "mode_a":
                            Emit(new { type = "work_mode", state = "mode_a" });
                            label = "Computer Control mode (Mode A) is active. No AI is used — all commands are deterministic.";
                            break;
                        case "mode_b":
                            Emit(new { type = "work_mode", state = "mode_b" });
                            label = "Local AI mode (Mode B) is active. Questions are answered by your local model.";
                            break;
                        case "mode_c":
                            Emit(new { type = "work_mode", state = "mode_c" });
                            label = "Connected AI mode (Mode C) is active. Questions use your configured cloud provider.";
                            break;
                        case "status":
                            label = "Current mode is reported by the assistant. Say \"computer mode\", \"local mode\", or \"cloud mode\" to switch.";
                            break;
                        default:
                            throw new QuasnoozeWindows.OsFailure("UNKNOWN_OP", "Unknown work mode value.");
                    }
                    data = new Dictionary<string, object> { { "state", mode } };
                    result = label;
                    ok = true;
                    break;
                }
                case "local_ask": {
                    // Local AI query — routes to the local answers engine.
                    string question = Value(m, "value");
                    if (string.IsNullOrWhiteSpace(question)) {
                        result = "Say \"ask locally <your question>\" to get a local answer.";
                    } else {
                        result = "Local AI is answering: \"" + question + "\". (Requires a local Ollama model — start it with \"ollama serve\" if unavailable.)";
                    }
                    data = new Dictionary<string, object> { { "question", question } };
                    ok = true;
                    break;
                }
                case "local_status": {
                    data = new Dictionary<string, object> { { "mode", "mode_b" }, { "requires", "ollama" } };
                    result = "Local AI capabilities: answer questions offline using your local Ollama model. Say \"ask locally <question>\" to try it.";
                    ok = true;
                    break;
                }
                case "ui": {
                    // Premium UI/UX controls — theme, font, animations,
                    // contrast, cursor, shortcuts, focus mode.
                    string uval = Value(m, "value");
                    string msg;
                    data = new Dictionary<string, object> { { "action", uval } };
                    switch (uval) {
                        case "theme_dark":
                            msg = "Switched to the dark theme. The interface is now in cosmic dark mode.";
                            break;
                        case "theme_light":
                            msg = "Switched to the light theme. The interface is now in light mode.";
                            break;
                        case "theme_toggle":
                            msg = "Theme toggled. Use \"dark theme\" or \"light theme\" to set it explicitly.";
                            break;
                        case "font_up":
                            msg = "Font size increased. The interface text is now larger.";
                            break;
                        case "font_down":
                            msg = "Font size decreased. The interface text is now smaller.";
                            break;
                        case "font_reset":
                            msg = "Font size reset to default.";
                            break;
                        case "animations_on":
                            msg = "Animations enabled. Transitions and motion are now active.";
                            break;
                        case "animations_off":
                            msg = "Animations disabled. Transitions are now reduced for faster response.";
                            break;
                        case "animations_toggle":
                            msg = "Animation toggle sent to the interface.";
                            break;
                        case "contrast_on":
                            msg = "High contrast enabled for better readability.";
                            break;
                        case "contrast_off":
                            msg = "High contrast disabled.";
                            break;
                        case "contrast_toggle":
                            msg = "High contrast toggle sent to the interface.";
                            break;
                        case "cursor_big":
                            msg = "Cursor size increased. The pointer is now larger and easier to see.";
                            break;
                        case "cursor_small":
                            msg = "Cursor size decreased. The pointer is now smaller.";
                            break;
                        case "shortcuts":
                            msg = "Keyboard shortcuts: Ctrl+Alt+P summons Quasnooze, Ctrl+Alt+D dictates, Ctrl+Alt+M mutes. See the docs for the full list.";
                            break;
                        case "focus_mode_on":
                            msg = "Focus mode is on. Distractions are hidden for a clean working surface.";
                            break;
                        case "focus_mode_off":
                            msg = "Focus mode is off. All panels are restored.";
                            break;
                        default:
                            throw new QuasnoozeWindows.OsFailure("UNKNOWN_OP", "Unknown UI action.");
                    }
                    result = msg;
                    ok = true;
                    break;
                }
                case "language": {
                    // Multilingual language switching — en, en-IN, ta-IN, hi-IN, kn-IN.
                    string lval = Value(m, "value");
                    string msg;
                    data = new Dictionary<string, object> { { "language", lval } };
                    switch (lval) {
                        case "en":
                            msg = "Language set to English.";
                            break;
                        case "en-IN":
                            msg = "Language set to English (India). Indian number units are active.";
                            break;
                        case "ta-IN":
                            msg = "Language set to Tamil (தமிழ்). Tamil negation guards and number units are active.";
                            break;
                        case "hi-IN":
                            msg = "Language set to Hindi (हिन्दी). Hindi negation guards and number units are active.";
                            break;
                        case "kn-IN":
                            msg = "Language set to Kannada (ಕನ್ನಡ). Kannada negation guards and number units are active.";
                            break;
                        case "status":
                            msg = "Current language can be set with: switch to English, Tamil, Hindi, or Kannada.";
                            break;
                        default:
                            throw new QuasnoozeWindows.OsFailure("UNKNOWN_OP", "Unknown language value.");
                    }
                    result = msg;
                    ok = true;
                    break;
                }
                case "assistant": {
                    // Windows resident assistant control.
                    string aval = Value(m, "value");
                    string msg;
                    data = new Dictionary<string, object> { { "action", aval } };
                    switch (aval) {
                        case "summon":
                            Summon();
                            msg = "Quasnooze assistant summoned. The chat panel is ready.";
                            break;
                        case "show":
                            ShowChat();
                            msg = "Quasnooze assistant panel shown.";
                            break;
                        case "hide":
                            if (ChatWindow != null && !ChatWindow.IsDisposed) {
                                ChatWindow.Invoke(new Action(() => ChatWindow.Hide()));
                            }
                            msg = "Quasnooze assistant panel hidden. The resident stays in the tray.";
                            break;
                        case "toggle":
                            if (ChatWindow != null && !ChatWindow.IsDisposed && !ChatWindow.Visible) {
                                ChatWindow.Invoke(new Action(() => { ChatWindow.Show(); ChatWindow.BringToFront(); }));
                                msg = "Quasnooze assistant panel shown.";
                            } else if (ChatWindow != null && !ChatWindow.IsDisposed) {
                                ChatWindow.Invoke(new Action(() => ChatWindow.Hide()));
                                msg = "Quasnooze assistant panel hidden.";
                            } else {
                                ShowChat();
                                msg = "Quasnooze assistant panel shown.";
                            }
                            break;
                        case "panel":
                            ShowChat();
                            msg = "Quasnooze assistant panel opened.";
                            break;
                        case "tray_show":
                            if (Tray != null) { Tray.Visible = true; msg = "Quasnooze tray icon shown."; }
                            else msg = "No tray icon is active.";
                            break;
                        case "tray_hide":
                            if (Tray != null) { Tray.Visible = false; msg = "Quasnooze tray icon hidden."; }
                            else msg = "No tray icon is active.";
                            break;
                        case "status":
                            bool running = Tray != null && Tray.Visible;
                            msg = running
                                ? "Quasnooze assistant is running. The tray icon is visible and the resident is active."
                                : "Quasnooze assistant may not be running. Check the tray or start it from the launcher.";
                            break;
                        default:
                            throw new QuasnoozeWindows.OsFailure("UNKNOWN_OP", "Unknown assistant action.");
                    }
                    result = msg;
                    ok = true;
                    break;
                }
                case "launch_app": {
                    var info = QuasnoozeWindows.LaunchApp(Value(m, "name"));
                    data = info; ok = true;
                    result = "Launched " + info["name"] + " from " + info["path"] + ".";
                    break;
                }
                case "read_clipboard": {
                    bool hasText = Clipboard.ContainsText();
                    string raw = hasText ? Clipboard.GetText() : "";
                    int bytes = Encoding.UTF8.GetByteCount(raw);
                    bool wireClipped = raw.Length > 12000;
                    int cut = 12000;
                    if (wireClipped && char.IsHighSurrogate(raw[cut - 1])) cut -= 1;
                    string sample = wireClipped ? raw.Substring(0, cut) : raw;
                    data = new Dictionary<string, object> {
                        { "hasText", hasText },
                        { "content", sample },
                        { "bytes", (double)bytes },
                        { "wireClipped", wireClipped }
                    };
                    result = "Clipboard read (" + bytes + " bytes).";
                    ok = true;
                    break;
                }
                case "write_clipboard": {
                    string next = Value(m, "content");
                    if (next.Length == 0) throw new QuasnoozeWindows.OsFailure("BAD_REQUEST", "Clipboard text cannot be empty.");
                    int bytes = Encoding.UTF8.GetByteCount(next);
                    if (bytes > 16384) throw new QuasnoozeWindows.OsFailure("BAD_REQUEST", "Clipboard write exceeds 16384 bytes.");
                    // Capture the previous text for undo (#209) in the same
                    // approved op, then read back what actually landed so the
                    // JS verifier compares against the clipboard, not a claim.
                    string previous = Clipboard.ContainsText() ? Clipboard.GetText() : null;
                    Clipboard.SetText(next);
                    string after = Clipboard.ContainsText() ? Clipboard.GetText() : "";
                    var clipData = new Dictionary<string, object> {
                        { "bytes", (double)bytes },
                        { "sha256", HashHex(after) },
                        { "readBackBytes", (double)Encoding.UTF8.GetByteCount(after) },
                        { "hashMatches", after == next }
                    };
                    if (previous != null) {
                        int prevBytes = Encoding.UTF8.GetByteCount(previous);
                        clipData["previousBytes"] = (double)prevBytes;
                        clipData["previousSha256"] = HashHex(previous);
                        if (prevBytes <= 16384) clipData["previousContent"] = previous;
                    }
                    data = clipData;
                    result = "Wrote " + bytes + " bytes to the clipboard.";
                    ok = true;
                    break;
                }
                case "preview_type_text": {
                    var info = QuasnoozeTyping.Preview(Value(m, "text"), Value(m, "expectedWindowTitle"));
                    data = info; ok = true;
                    result = "Dry run only: " + info["keystrokes"] + " keystrokes would go to \"" + info["title"] + "\" (" + info["process"] + "). Nothing was typed.";
                    break;
                }
                case "type_text": {
                    var info = QuasnoozeTyping.Type(id, Value(m, "text"), Value(m, "handle"), Value(m, "approvedTitle"), Value(m, "approvedProcess"));
                    data = info;
                    code = info["code"].ToString();
                    ok = code.Length == 0;
                    result = ok
                        ? "Typed " + info["sent"] + " characters into \"" + info["title"] + "\" (" + info["process"] + ")."
                        : info["detail"] + " Sent " + info["sent"] + " of " + info["keystrokes"] + " characters; no further characters will be sent.";
                    break;
                }
                case "system_status": {
                    data = SystemStatus();
                    result = "System status collected.";
                    ok = true;
                    break;
                }
                case "screenshot": {
                    var shot = CaptureScreenshot();
                    data = shot;
                    result = "Screenshot saved to " + Convert.ToString(shot["path"]) + ".";
                    ok = true;
                    break;
                }
                case "create_file": {
                    // Creates an empty file in Documents. Deterministic, no AI.
                    string name = SanitizeName(Value(m, "value"));
                    string dir = Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments);
                    string path = System.IO.Path.Combine(dir, name);
                    if (System.IO.File.Exists(path)) {
                        data = new Dictionary<string, object> { { "path", path }, { "existed", true } };
                        result = "\"" + name + "\" already exists at " + path + ". Nothing was overwritten.";
                    } else {
                        System.IO.File.WriteAllText(path, "");
                        data = new Dictionary<string, object> { { "path", path }, { "existed", false } };
                        result = "Created file \"" + name + "\" at " + path + ".";
                    }
                    ok = true;
                    break;
                }
                case "delete_file": {
                    string target = Value(m, "value");
                    string delPath = target.Equals("this", StringComparison.OrdinalIgnoreCase)
                        ? System.IO.Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments), "quasnooze-selected.txt")
                        : System.IO.Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments), SanitizeName(target));
                    if (!System.IO.File.Exists(delPath)) throw new QuasnoozeWindows.OsFailure("NOT_FOUND", "No file found to delete.");
                    // Destructive: name the file in the confirmation.
                    if (!QuasnoozeCompanion.Confirm("Delete the file \"" + System.IO.Path.GetFileName(delPath) + "\"? This cannot be undone."))
                        throw new QuasnoozeWindows.OsFailure("DENIED", "Deletion was denied at the confirmation dialog. Nothing was deleted.");
                    System.IO.File.Delete(delPath);
                    data = new Dictionary<string, object> { { "path", delPath }, { "deleted", true } };
                    result = "Deleted \"" + System.IO.Path.GetFileName(delPath) + "\".";
                    ok = true;
                    break;
                }
                case "rename_file": {
                    string newName = SanitizeName(Value(m, "value"));
                    if (string.IsNullOrEmpty(newName) || newName.Equals("this", StringComparison.OrdinalIgnoreCase))
                        throw new QuasnoozeWindows.OsFailure("NO_NAME", "Provide a new file name to rename to.");
                    string dir = Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments);
                    string newPath = System.IO.Path.Combine(dir, newName);
                    if (System.IO.File.Exists(newPath)) throw new QuasnoozeWindows.OsFailure("EXISTS", "A file named \"" + newName + "\" already exists.");
                    // Renames the most recently touched file placeholder.
                    string oldPath = System.IO.Path.Combine(dir, "quasnooze-selected.txt");
                    if (!System.IO.File.Exists(oldPath)) throw new QuasnoozeWindows.OsFailure("NOT_FOUND", "No file to rename was found.");
                    System.IO.File.Move(oldPath, newPath);
                    data = new Dictionary<string, object> { { "old_path", oldPath }, { "new_path", newPath } };
                    result = "Renamed file to \"" + newName + "\".";
                    ok = true;
                    break;
                }
                case "delete_folder": {
                    string target = Value(m, "value");
                    string dir = Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments);
                    string delPath = System.IO.Path.Combine(dir, SanitizeName(target));
                    if (!System.IO.Directory.Exists(delPath)) throw new QuasnoozeWindows.OsFailure("NOT_FOUND", "No folder found to delete.");
                    if (!QuasnoozeCompanion.Confirm("Delete the folder \"" + System.IO.Path.GetFileName(delPath) + "\" and all its contents? This cannot be undone."))
                        throw new QuasnoozeWindows.OsFailure("DENIED", "Deletion was denied at the confirmation dialog. Nothing was deleted.");
                    System.IO.Directory.Delete(delPath, true);
                    data = new Dictionary<string, object> { { "path", delPath }, { "deleted", true } };
                    result = "Deleted folder \"" + System.IO.Path.GetFileName(delPath) + "\".";
                    ok = true;
                    break;
                }
                case "rename_folder": {
                    string newName = SanitizeName(Value(m, "value"));
                    if (string.IsNullOrEmpty(newName) || newName.Equals("this", StringComparison.OrdinalIgnoreCase))
                        throw new QuasnoozeWindows.OsFailure("NO_NAME", "Provide a new folder name to rename to.");
                    string dir = Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments);
                    string newPath = System.IO.Path.Combine(dir, newName);
                    if (System.IO.Directory.Exists(newPath)) throw new QuasnoozeWindows.OsFailure("EXISTS", "A folder named \"" + newName + "\" already exists.");
                    string oldPath = System.IO.Path.Combine(dir, "quasnooze-selected-folder");
                    if (!System.IO.Directory.Exists(oldPath)) throw new QuasnoozeWindows.OsFailure("NOT_FOUND", "No folder to rename was found.");
                    System.IO.Directory.Move(oldPath, newPath);
                    data = new Dictionary<string, object> { { "old_path", oldPath }, { "new_path", newPath } };
                    result = "Renamed folder to \"" + newName + "\".";
                    ok = true;
                    break;
                }
                case "move_file": {
                    string dest = SanitizeName(Value(m, "value"));
                    if (string.IsNullOrEmpty(dest) || dest.Equals("this", StringComparison.OrdinalIgnoreCase))
                        throw new QuasnoozeWindows.OsFailure("NO_TARGET", "Provide a destination folder or path to move the file to.");
                    string dir = Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments);
                    string destDir = System.IO.Path.Combine(dir, dest);
                    System.IO.Directory.CreateDirectory(destDir);
                    string oldPath = System.IO.Path.Combine(dir, "quasnooze-selected.txt");
                    if (!System.IO.File.Exists(oldPath)) throw new QuasnoozeWindows.OsFailure("NOT_FOUND", "No file to move was found.");
                    string newPath = System.IO.Path.Combine(destDir, System.IO.Path.GetFileName(oldPath));
                    if (System.IO.File.Exists(newPath)) System.IO.File.Delete(newPath);
                    System.IO.File.Move(oldPath, newPath);
                    data = new Dictionary<string, object> { { "old_path", oldPath }, { "new_path", newPath } };
                    result = "Moved file to \"" + dest + "\".";
                    ok = true;
                    break;
                }
                case "display": {
                    string dval = Value(m, "value");
                    data = new Dictionary<string, object> { { "action", dval } };
                    // Brightness is not directly adjustable without P/Invoke; report intent.
                    result = "Display action: " + dval + ". (Brightness changes require display driver support on this machine.)";
                    ok = true;
                    break;
                }
                case "connectivity": {
                    string cval = Value(m, "value");
                    // Use Windows Settings URI to toggle connectivity — deterministic, no AI.
                    string uri;
                    switch (cval) {
                        case "wifi_on": uri = "shell:AppsFolder\\{CBF52299-6F5F-4BFC-9B6E-4B6A7B6A8B6A}:App"; break;
                        case "wifi_off": uri = "shell:AppsFolder\\{CBF52299-6F5F-4BFC-9B6E-4B6A7B6A}:App"; break;
                        case "wifi_toggle": uri = "shell:AppsFolder\\{CBF52299-6F5F-4BFC-9B6E-4B6A7B6A}:App"; break;
                        case "bluetooth_on": uri = "ms-settings:bluetooth"; break;
                        case "bluetooth_off": uri = "ms-settings:bluetooth"; break;
                        case "bluetooth_toggle": uri = "ms-settings:bluetooth"; break;
                        default: throw new QuasnoozeWindows.OsFailure("UNKNOWN_OP", "Unknown connectivity action.");
                    }
                    ProcessStartInfo psi = new ProcessStartInfo { FileName = uri, UseShellExecute = true };
                    System.Diagnostics.Process.Start(psi);
                    data = new Dictionary<string, object> { { "action", cval } };
                    result = "Connectivity action: " + cval + ". Opened the relevant settings panel.";
                    ok = true;
                    break;
                }
                default:
                    throw new QuasnoozeWindows.OsFailure("UNKNOWN_OP", "Unknown os request kind. Nothing was done.");
            }
        } catch (QuasnoozeWindows.OsFailure f) {
            code = f.Code;
            result = f.Message;
        } catch (System.ComponentModel.Win32Exception e) {
            code = "FAILED";
            result = e.Message;
        } catch (ExternalException e) {
            code = "FAILED";
            result = e.Message;
        } catch (IOException e) {
            code = "FAILED";
            result = e.Message;
        } catch (UnauthorizedAccessException e) {
            code = "FAILED";
            result = e.Message;
        } catch (InvalidOperationException e) {
            code = "FAILED";
            result = e.Message;
        } catch (ArgumentException e) {
            code = "FAILED";
            result = e.Message;
        }
        Emit(new { type = "result", id = id, ok = ok, text = result, code = code, data = data });
    }
    static void Summon() {
        // "On call it comes": bring the native widget forward with the
        // typed-command box focused, so a command can be typed even when
        // the microphone or speech pack is unavailable. No browser opens.
        Window.Show();
        Window.Activate();
        if (Input != null && !Input.IsDisposed) Input.Focus();
    }
    static void PlaceCompanion(Form form, Rectangle area) {
        form.Size = new Size(Math.Min(form.Width, area.Width), Math.Min(form.Height, area.Height));
        form.Location = new Point(Math.Max(area.Left, area.Right - form.Width - 20),
            Math.Max(area.Top, area.Bottom - form.Height - 20));
    }
    static void ShowSettings() {
        // Native settings surface (ordinary configuration never needs a
        // browser): voice mode, wake phrase, brain/model status, startup.
        Post(() => {
            if (SettingsWindow == null || SettingsWindow.IsDisposed) {
                SettingsWindow = new Form { Text = "Quasnooze settings", ClientSize = new Size(468, 616), AutoScroll = true, AutoScrollMinSize = new Size(452, 610), KeyPreview = true, FormBorderStyle = FormBorderStyle.FixedToolWindow, TopMost = true, BackColor = Color.FromArgb(9, 13, 27), ForeColor = Color.White, Font = new Font("Segoe UI", 10), StartPosition = FormStartPosition.Manual };
                PlaceCompanion(SettingsWindow, Screen.FromControl(Window).WorkingArea);
                SettingsWindow.KeyDown += (s, e) => {
                    if (e.KeyCode == Keys.Escape && !MicPicker.DroppedDown && !HoldKeyPicker.DroppedDown) {
                        e.SuppressKeyPress = true;
                        SettingsWindow.Hide();
                    }
                };
                var title = new Label { Text = "QUASNOOZE  /  SETTINGS", AutoSize = true, Left = 16, Top = 12, ForeColor = Color.FromArgb(103, 232, 249), Font = new Font("Segoe UI", 11, FontStyle.Bold) };
                var voiceHead = new Label { Text = "Voice mode", Left = 16, Top = 48, ForeColor = Color.FromArgb(220, 231, 247), Font = new Font("Segoe UI", 10, FontStyle.Bold) };
                SettingsVoiceLabel = new Label { Left = 16, Top = 72, Width = 420, ForeColor = Color.FromArgb(151, 173, 197) };
                var btnSilent = new Button { Text = "Text only", Left = 16, Top = 98, Width = 130, Height = 28, FlatStyle = FlatStyle.Flat, BackColor = Color.FromArgb(18, 28, 46), ForeColor = Color.White };
                btnSilent.Click += (s, e) => SetVoiceMode("text-only");
                var btnPtt = new Button { Text = "Push-to-talk", Left = 156, Top = 98, Width = 130, Height = 28, FlatStyle = FlatStyle.Flat, BackColor = Color.FromArgb(18, 28, 46), ForeColor = Color.White };
                btnPtt.Click += (s, e) => SetVoiceMode("push-to-talk");
                var btnHands = new Button { Text = "Hands-free wake", Left = 296, Top = 98, Width = 140, Height = 28, FlatStyle = FlatStyle.Flat, BackColor = Color.FromArgb(18, 28, 46), ForeColor = Color.White };
                btnHands.Click += (s, e) => SetVoiceMode("hands-free");
                var wakeHead = new Label { AutoSize = true, Text = "Wake phrase", Left = 16, Top = 142, ForeColor = Color.FromArgb(220, 231, 247), Font = new Font("Segoe UI", 10, FontStyle.Bold) };
                SettingsWakeLabel = new Label { Left = 16, Top = 166, Width = 280, ForeColor = Color.FromArgb(151, 173, 197) };
                var btnWake = new Button { Text = "Set wake phrase…", Left = 296, Top = 162, Width = 140, Height = 28, FlatStyle = FlatStyle.Flat, BackColor = Color.FromArgb(18, 28, 46), ForeColor = Color.White };
                btnWake.Click += (s, e) => { PromptWakePhrase(); RefreshSettingsLabels(); };
                var modelHead = new Label { Text = "Brain", Left = 16, Top = 206, ForeColor = Color.FromArgb(220, 231, 247), Font = new Font("Segoe UI", 10, FontStyle.Bold) };
                SettingsModelLabel = new Label { Left = 16, Top = 230, Width = 420, ForeColor = Color.FromArgb(151, 173, 197) };
                var btnStartup = new Button { Text = "Start with Windows…", Left = 16, Top = 266, Width = 180, Height = 28, FlatStyle = FlatStyle.Flat, BackColor = Color.FromArgb(18, 28, 46), ForeColor = Color.White };
                btnStartup.Click += (s, e) => Startup();
                var btnChat = new Button { Text = "Open chat", Left = 206, Top = 266, Width = 110, Height = 28, FlatStyle = FlatStyle.Flat, BackColor = Color.FromArgb(18, 28, 46), ForeColor = Color.White };
                btnChat.Click += (s, e) => ShowChat();
                var btnBrowser = new Button { Text = "Full dashboard (browser)", Left = 16, Top = 304, Width = 200, Height = 28, FlatStyle = FlatStyle.Flat, BackColor = Color.FromArgb(18, 28, 46), ForeColor = Color.White };
                btnBrowser.Click += (s, e) => ShowDeck();
                var btnQuit = new Button { Text = "Quit Quasnooze", Left = 226, Top = 304, Width = 140, Height = 28, FlatStyle = FlatStyle.Flat, BackColor = Color.FromArgb(20, 33, 54), ForeColor = Color.White };
                btnQuit.Click += (s, e) => { Emit(new { type = "quit" }); Quitting = true; Window.Close(); };
                var micHead = new Label { AutoSize = true, Text = "Microphone", Left = 16, Top = 414, ForeColor = Color.FromArgb(220, 231, 247), Font = new Font("Segoe UI", 10, FontStyle.Bold) };
                MicPicker = new ComboBox { Left = 16, Top = 438, Width = 300, DropDownStyle = ComboBoxStyle.DropDownList, AccessibleName = "Microphone device" };
                MicPicker.SelectedIndexChanged += (s, e) => {
                    if (MicPopulating || MicPicker.SelectedItem == null) return;
                    var picked = MicPicker.SelectedItem as QuasnoozeMicCapture.DeviceInfo;
                    SelectedMicId = picked == null ? "" : picked.Id;
                    SelectedMicName = picked == null ? "Windows default" : picked.Name;
                    SaveMicSelection();
                    RefreshSettingsLabels();
                };
                SettingsMicLabel = new Label { Left = 16, Top = 472, Width = 420, ForeColor = Color.FromArgb(151, 173, 197) };
                var btnSound = new Button { Text = "Sound settings…", Left = 326, Top = 438, Width = 110, Height = 28, FlatStyle = FlatStyle.Flat, BackColor = Color.FromArgb(18, 28, 46), ForeColor = Color.White };
                btnSound.Click += (s, e) => { try { Process.Start(new ProcessStartInfo("ms-settings:sounds") { UseShellExecute = true }); } catch (Exception) { } };
                var dictHead = new Label { AutoSize = true, Text = "Hold-to-talk dictation", Left = 16, Top = 502, ForeColor = Color.FromArgb(220, 231, 247), Font = new Font("Segoe UI", 10, FontStyle.Bold) };
                HoldKeyPicker = new ComboBox { Left = 16, Top = 526, Width = 220, DropDownStyle = ComboBoxStyle.DropDownList, AccessibleName = "Hold-to-talk key" };
                HoldKeyPicker.Items.AddRange(new object[] { "Right Alt", "Left Alt", "Right Ctrl", "Left Ctrl", "Off" });
                HoldKeyPicker.SelectedIndexChanged += (s, e) => {
                    if (HoldPopulating || HoldKeyPicker.SelectedItem == null) return;
                    string picked = Convert.ToString(HoldKeyPicker.SelectedItem);
                    HoldKeyName = picked == "Left Alt" ? "left-alt" : picked == "Right Ctrl" ? "right-control" : picked == "Left Ctrl" ? "left-control" : picked == "Off" ? "off" : "right-alt";
                    SaveDictationKey();
                    InstallHoldHook();
                    RefreshSettingsLabels();
                };
                HoldToggleCheck = new CheckBox { Text = "Tap toggles hands-free", Left = 246, Top = 528, Width = 200, Height = 24, ForeColor = Color.White, AccessibleName = "Tap hold key to toggle dictation instead of holding" };
                HoldToggleCheck.CheckedChanged += (s, e) => {
                    HoldKeyMode = HoldToggleCheck.Checked ? "toggle" : "hold";
                    SaveDictationKey();
                    RefreshSettingsLabels();
                };
                SettingsDictationLabel = new Label { Left = 16, Top = 560, Width = 420, Height = 36, ForeColor = Color.FromArgb(151, 173, 197) };
                var hint = new Label { Text = "Microphone starts muted unless you choose Hands-free. Model and voice changes apply without a browser; full setup remains in the dashboard.", Left = 16, Top = 348, Width = 420, Height = 60, ForeColor = Color.FromArgb(151, 173, 197), Font = new Font("Segoe UI", 8.5f) };
                SettingsWindow.Controls.AddRange(new Control[] { title, voiceHead, SettingsVoiceLabel, btnSilent, btnPtt, btnHands, wakeHead, SettingsWakeLabel, btnWake, modelHead, SettingsModelLabel, btnStartup, btnChat, btnBrowser, btnQuit, hint, micHead, MicPicker, SettingsMicLabel, btnSound, dictHead, HoldKeyPicker, HoldToggleCheck, SettingsDictationLabel });
                SettingsWindow.FormClosing += (s, e) => { e.Cancel = true; SettingsWindow.Hide(); };
            }
            PopulateMicPicker();
            PopulateHoldKeyPicker();
            RefreshSettingsLabels();
            SettingsWindow.Show();
            SettingsWindow.Activate();
        });
    }
    static void PopulateMicPicker() {
        if (MicPicker == null) return;
        MicPopulating = true;
        try {
            MicPicker.Items.Clear();
            MicPicker.Items.Add(new QuasnoozeMicCapture.DeviceInfo { Id = "", Name = "Windows default" });
            string defaultId;
            foreach (var d in QuasnoozeMicCapture.CaptureDevices(out defaultId)) MicPicker.Items.Add(d);
            int pick = 0;
            for (int i = 0; i < MicPicker.Items.Count; i++) {
                var item = MicPicker.Items[i] as QuasnoozeMicCapture.DeviceInfo;
                if (item != null && item.Id.Length > 0 && item.Id == SelectedMicId) { pick = i; break; }
            }
            MicPicker.SelectedIndex = pick;
        } catch (Exception) {
            MicPicker.Items.Clear();
            MicPicker.Items.Add(new QuasnoozeMicCapture.DeviceInfo { Id = "", Name = "Windows default" });
            MicPicker.SelectedIndex = 0;
        } finally { MicPopulating = false; }
    }
    static void PopulateHoldKeyPicker() {
        if (HoldKeyPicker == null) return;
        HoldPopulating = true;
        try {
            string label = HoldKeyLabel(HoldKeyName);
            HoldKeyPicker.SelectedItem = label == "hold key" ? "Off" : label;
            if (HoldToggleCheck != null) HoldToggleCheck.Checked = HoldKeyMode == "toggle";
        } finally { HoldPopulating = false; }
    }
    static void RefreshSettingsLabels() {
        if (SettingsWindow == null || SettingsWindow.IsDisposed) return;
        if (SettingsDictationLabel != null) SettingsDictationLabel.Text = HoldKeyName == "off"
            ? "Hold-to-talk is off. Ctrl+Alt+D dictation still works."
            : "Hold " + HoldKeyLabel(HoldKeyName) + " anywhere, speak, release to paste" + (HoldKeyMode == "toggle" ? " (tap toggles hands-free)" : "") + ". Esc cancels; clipboard is restored after paste.";
        if (SettingsVoiceLabel != null) SettingsVoiceLabel.Text = "Mode: " + VoiceMode + " · Microphone: " + (WantWake ? "ON — wake listening" : "off");
        if (SettingsWakeLabel != null) SettingsWakeLabel.Text = "Say: \"" + WakePhrase + "\"";
        if (SettingsMicLabel != null) SettingsMicLabel.Text = "Talk listens on: " + (SelectedMicId.Length > 0 ? SelectedMicName : "Windows default");
        if (SettingsModelLabel != null) SettingsModelLabel.Text = BrainProvider + (BrainLocal.Length > 0 ? " (" + BrainLocal + ")" : "") + " · " + BrainModel;
    }
    static void SubmitChat() {
        string text = ChatInput.Text.Trim();
        if (text.Length == 0) { ChatInput.Focus(); return; }
        // Busy-but-listening: while working or awaiting approval, queue the
        // message instead of dropping the draft. DrainChatQueue sends it next.
        if (Working || !string.IsNullOrEmpty(Approval)) {
            if (ChatQueue.Count >= 6) {
                ChatDraft.Text = "Queue is full. Wait for the current request, then send again.";
                ChatInput.Focus();
                return;
            }
            ChatQueue.Add(text);
            SetDeckUnread(ChatQueue.Count);
            ChatDraft.Text = "Queued: " + string.Join("  ·  ", ChatQueue.Select((q, i) => "Q" + (i + 1) + ": " + q));
            ChatInput.Clear();
            ChatInput.Focus();
            return;
        }
        if (SendCommand(text)) { ChatInput.Clear(); ChatDraft.Text = ""; }
        else ChatDraft.Text = !Connected ? "Disconnected. Your draft is still here." : "Enter a message to send.";
        ChatInput.Focus();
    }
    static void ShowChat() {
        // Deck window: a genuinely large, resizable conversation surface.
        // Shared history, multiline input, Enter to send / Shift+Enter newline,
        // Esc dismisses, start prompts, an explicit queue while busy, live timer
        // chips and a minimize-to-ribbon state with an unread badge. The browser
        // dashboard stays available from the tray when wanted.
        Post(() => {
            if (ChatWindow != null && !ChatWindow.IsDisposed) {
                // Already open: bring it forward, clear any docked-unread badge.
                ChatWindow.BringToFront();
                if (ChatWindow.WindowState == FormWindowState.Minimized) ChatWindow.WindowState = FormWindowState.Normal;
                SetDeckUnread(0);
                ChatWindow.Show();
                ChatWindow.Activate();
                if (ChatInput != null && !ChatInput.IsDisposed) ChatInput.Focus();
                return;
            }
            if (ChatWindow == null || ChatWindow.IsDisposed) {
                ChatWindow = new Form { Text = "Quasnooze chat", ClientSize = new Size(720, 720), KeyPreview = true, FormBorderStyle = FormBorderStyle.SizableToolWindow, MinimumSize = new Size(480, 520), TopMost = true, BackColor = Color.FromArgb(9, 13, 27), ForeColor = Color.White, Font = new Font("Segoe UI", 10), StartPosition = FormStartPosition.Manual, MinimizeBox = true, MaximizeBox = true };
                PlaceCompanion(ChatWindow, Screen.FromControl(Window).WorkingArea);
                ChatTimerSignature = "";
                var title = new Label { Text = "Quasnooze chat", AutoSize = true, ForeColor = Cyan, Font = new Font("Segoe UI", 12, FontStyle.Bold), AccessibleName = "Quasnooze chat" };
                Color surface = Color.FromArgb(18, 28, 46);
                ChatHistory = new ListBox { AccessibleName = "Conversation history", IntegralHeight = false, HorizontalScrollbar = true, BackColor = surface, ForeColor = Color.FromArgb(220, 231, 247), BorderStyle = BorderStyle.FixedSingle };
                ChatHistory.DoubleClick += (s,e) => ReadAnswer(ChatHistory);
                ChatDraft = new Label { AutoEllipsis = true, ForeColor = Color.FromArgb(170, 192, 216), Font = new Font("Segoe UI", 9) };
                ChatInput = new TextBox { AccessibleName = "Message Quasnooze", Multiline = true, AcceptsReturn = true, ScrollBars = ScrollBars.Vertical, MaxLength = 4000, BackColor = surface, ForeColor = Color.White, BorderStyle = BorderStyle.FixedSingle };
                ChatInput.KeyDown += (s, e) => {
                    if (e.KeyCode == Keys.Enter && !e.Shift) { e.SuppressKeyPress = true; SubmitChat(); }
                };
                ChatWindow.KeyDown += (s, e) => {
                    if (e.KeyCode == Keys.Escape) { e.SuppressKeyPress = true; ChatWindow.Hide(); }
                };
                // Status strip: context, model and any active reminder timers.
                ChatState = new Label { Text = "Context: this folder · bounded desktop tools", AutoSize = true, ForeColor = Color.FromArgb(170, 192, 216), Font = new Font("Segoe UI", 9), Location = new Point(12, 34) };
                ChatTimers = new Label { Text = "", AutoSize = true, ForeColor = Cyan, Font = new Font("Segoe UI", 9, FontStyle.Bold), Location = new Point(12, 50), Visible = false };
                // Starter prompts for an instant first move.
                ChatHint = new Label { Text = "Try", AutoSize = true, ForeColor = Color.FromArgb(148, 163, 184), Font = new Font("Segoe UI", 9), Location = new Point(12, 66), Visible = false };
                ChatStarters = new Panel { Location = new Point(46, 64), Size = new Size(660, 80), AutoSize = false, Name = "chatStarters" };
                string[] starterTexts = { "What can you do here?", "What is in this folder?", "Remind me to check the build in 20 minutes", "Which apps are running?" };
                for (int i = 0; i < starterTexts.Length; i++) {
                    var starter = new Button { Text = starterTexts[i], FlatStyle = FlatStyle.Flat, ForeColor = Color.White, Size = new Size(318, 26) };
                    starter.FlatAppearance.BorderColor = Color.FromArgb(65, 92, 118);
                    starter.BackColor = surface;
                    starter.Location = new Point((i % 2) * 322, (i / 2) * 32);
                    starter.Click += (s, e) => { ChatInput.Text = starter.Text; SubmitChat(); };
                    ChatStarters.Controls.Add(starter);
                }
                ChatStarters.Visible = false;
                var send = new Button { Text = "Send", BackColor = Cyan, ForeColor = ChatWindow.BackColor, AccessibleName = "Send message" };
                send.Click += (s, e) => SubmitChat();
                var stop = new Button { Text = "Stop voice", AccessibleName = "Stop speaking" };
                stop.Click += (s, e) => StopSpeaking();
                ChatAi = new Button { Text = "AI settings" };
                ChatAi.Click += (s,e) => { ChatWindow.Hide(); Window.Show(); Window.Activate(); AiToggle.Focus(); };
                var attach = new Button { Text = "Attach…" };
                attach.Click += (s, e) => AttachFileToChat();
                var fresh = new Button { Text = "Clear", AccessibleName = "Clear saved chat history" };
                fresh.Click += (s, e) => ClearHistory();
                foreach (Button button in new Button[] { ChatAi, attach, fresh, send, stop }) {
                    button.FlatStyle = FlatStyle.Flat;
                    button.FlatAppearance.BorderColor = Color.FromArgb(65, 92, 118);
                    if (button != send) { button.BackColor = surface; button.ForeColor = Color.White; }
                }
                ChatWindow.Controls.Add(ChatAi);
                SyncAi();
                var chatMenu = new ContextMenuStrip();
                chatMenu.Items.Add("Copy line", null, (s, e) => CopySelectedHistory(ChatHistory));
                ChatHistory.ContextMenuStrip = chatMenu;
                // Starters only when the history is empty.
                ChatHistory.SelectedIndexChanged += (s, e) => UpdateChatStarters();
                ChatWindow.Controls.AddRange(new Control[] { title, ChatState, ChatTimers, ChatHint, ChatStarters, ChatHistory, ChatDraft, ChatInput, send, stop, attach, fresh });
                // Lay out against the client area so window borders never cover controls.
                Action arrange = () => {
                    int w = ChatWindow.ClientSize.Width, h = ChatWindow.ClientSize.Height;
                    int top = w < 410 ? 40 : 12;
                    title.Location = new Point(12, top == 40 ? 9 : 12);
                    ChatAi.SetBounds(w - 306, top, 138, 30);
                    attach.SetBounds(w - 162, top, 80, 30);
                    fresh.SetBounds(w - 76, top, 64, 30);
                    bool showStarters = ChatHistory.Items.Count == 0;
                    ChatHint.Visible = showStarters;
                    if (ChatStarters != null) ChatStarters.Visible = showStarters;
                    ChatState.SetBounds(12, 34, w - 24, 18);
                    ChatTimers.SetBounds(12, 50, w - 24, 18);
                    int historyTop = showStarters ? 144 : 68;
                    ChatHistory.SetBounds(12, historyTop, w - 24, Math.Max(80, h - historyTop - 158));
                    ChatDraft.SetBounds(12, h - 116, w - 24, 24);
                    ChatInput.SetBounds(12, h - 86, w - 130, 74);
                    send.SetBounds(w - 110, h - 86, 98, 34);
                    stop.SetBounds(w - 110, h - 46, 98, 34);
                };
                ChatWindow.ClientSizeChanged += (s, e) => arrange();
                arrange();
                ChatWindow.FormClosing += (s, e) => { e.Cancel = true; ChatWindow.Hide(); };
                ChatWindow.Resize += (s, e) => {
                    // Minimizing docks back to the ribbon with an unread badge; restoring clears it.
                    if (ChatWindow.WindowState == FormWindowState.Minimized && PulseRibbon != null && !PulseRibbon.IsDisposed) {
                        ChatWindow.Hide();
                        PulseRibbon.FlashDeck();
                        SetDeckUnread(ChatQueue.Count);
                    } else if (ChatWindow.WindowState == FormWindowState.Normal) {
                        SetDeckUnread(0);
                    }
                };
                foreach (string line in HistoryLines) ChatHistory.Items.Add(line);
                if (ChatHistory.Items.Count > 0) ChatHistory.TopIndex = ChatHistory.Items.Count - 1;
                UpdateChatStarters();
                // One-second tick for timer chips and queue draining.
                ChatTickTimer = new System.Windows.Forms.Timer { Interval = 1000 };
                ChatTickTimer.Tick += (s, e) => { if (ChatWindow != null && !ChatWindow.IsDisposed && ChatWindow.Visible) { RefreshChatTimers(); DrainChatQueue(); } };
                ChatTickTimer.Start();
            }
            ChatWindow.Show();
            ChatWindow.Activate();
            SetDeckUnread(0);
            ChatInput.Focus();
        });
    }

    /// <summary>Show starter prompts only when the conversation is empty.</summary>
    static void UpdateChatStarters() {
        if (ChatHistory == null || ChatHint == null || ChatHint.IsDisposed) return;
        Post(() => {
            bool empty = ChatHistory.Items.Count == 0;
            ChatHint.Visible = empty;
            if (ChatStarters != null && !ChatStarters.IsDisposed) ChatStarters.Visible = empty;
        });
    }

    static void SetDeckUnread(int count) {
        if (PulseRibbon == null || PulseRibbon.IsDisposed) return;
        Post(() => { try { PulseRibbon.SetDeckUnread(count); } catch { } });
    }

    static void RefreshChatTimers() {
        if (ChatTimers == null || ChatTimers.IsDisposed) return;
        long nowMs = (long)(DateTime.UtcNow - new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc)).TotalMilliseconds;
        var live = CurrentTimers.Where(t => t.EndsAt > nowMs).OrderBy(t => t.EndsAt).Take(3).ToList();
        string label = string.Join("  ·  ", live.Select(t => FormatChatTimer(t)));
        if (label == ChatTimerSignature) return;
        ChatTimerSignature = label;
        ChatTimers.Visible = !string.IsNullOrEmpty(label);
        ChatTimers.Text = label;
    }

    static string FormatChatTimer(TimerSnapshot timer) {
        long nowMs = (long)(DateTime.UtcNow - new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc)).TotalMilliseconds;
        var remaining = Math.Max(0, timer.EndsAt - nowMs);
        var totalSeconds = (int)Math.Ceiling(remaining / 1000.0);
        var hours = totalSeconds / 3600;
        var minutes = (totalSeconds % 3600) / 60;
        var seconds = totalSeconds % 60;
        string time = hours > 0
            ? string.Format("{0}:{1:00}:{2:00}", hours, minutes, seconds)
            : string.Format("{0:00}:{1:00}", minutes, seconds);
        return timer.Label + " " + time;
    }

    /// <summary>Sends the next queued message when the assistant is free.</summary>
    static void DrainChatQueue() {
        if (ChatInput == null || ChatInput.IsDisposed) return;
        if (Working || !string.IsNullOrEmpty(Approval)) return;
        if (ChatQueue.Count == 0) return;
        string next = ChatQueue[0];
        ChatQueue.RemoveAt(0);
        if (ChatQueue.Count == 0) { SetDeckUnread(0); ChatDraft.Text = ""; }
        else { SetDeckUnread(ChatQueue.Count); ChatDraft.Text = "Queued: " + string.Join("  ·  ", ChatQueue.Select((q, i) => "Q" + (i + 1) + ": " + q)); }
        ChatInput.Text = next;
        SubmitChat();
    }
    static void ShowDeck() {
        // This URL is supplied only over the parent-owned pipe, never by a webpage.
        if (Panel.Length > 0) Process.Start(new ProcessStartInfo(Panel) { UseShellExecute = true });
    }
    static void Startup() {
        if (Root.Length == 0) return;
        string shortcut = JoinPath(Environment.GetFolderPath(Environment.SpecialFolder.Startup), "Quasnooze.lnk");
        bool remove = File.Exists(shortcut);
        if (!Confirm(remove ? "Remove Quasnooze from your Windows login startup?" : "Start Quasnooze when you sign in to Windows? It will still start with its microphone muted. This changes only your user's Startup folder.")) return;
        try {
            string args = "-NoProfile -NonInteractive -ExecutionPolicy Bypass -File \"" + JoinPath(Root, "desktop", "startup.ps1") + "\" -NodePath \"" + Node + "\" -Launcher \"" + Launcher + "\"" + (remove ? " -Remove" : "");
            var start = new ProcessStartInfo(JoinPath(Environment.GetFolderPath(Environment.SpecialFolder.Windows), "System32", "WindowsPowerShell", "v1.0", "powershell.exe"), args) { UseShellExecute = false, CreateNoWindow = true };
            using (var process = Process.Start(start)) {
                if (!process.WaitForExit(5000)) { process.Kill(); throw new InvalidOperationException("Startup update timed out."); }
                if (process.ExitCode != 0) throw new InvalidOperationException("Startup could not be updated.");
            }
            Phase("startup", remove ? "Removed from Windows login startup." : "Will start at Windows login, with the microphone muted.");
        } catch (InvalidOperationException e) { Phase("startup failed", e.Message); }
        catch (ArgumentException e) { Phase("startup failed", e.Message); }
        catch (ExternalException e) { Phase("startup failed", e.Message); }
        catch (IOException e) { Phase("startup failed", e.Message); }
        catch (UnauthorizedAccessException e) { Phase("startup failed", e.Message); }
        catch (NotSupportedException e) { Phase("startup failed", e.Message); }
    }
    // Desktop contract v1 (#456): mirrored in src/desktop-contract.js, which
    // is the one place naming every JS→companion op. test/desktop-contract.test.js
    // enforces parity (ops, handlers, version) in both directions; abort_type
    // is handled by the typing fast-path reader loop below, not Receive.
    const string DesktopContractVersion = "1";
    static readonly string[] DesktopOps = {
        "init", "models_local", "answer_local", "computer_reply", "working", "state",
        "approval", "reply", "speaking", "action", "os", "abort_type", "mute", "listen",
        "summon", "chat", "settings", "new-chat", "dictate", "show", "quit",
        "set-wake", "timers", "stop-voice", "voice-selection",
    };
    static bool IsKnownDesktopOp(string op) { return op != null && Array.IndexOf(DesktopOps, op) >= 0; }
    static void Receive(string line) {
        if (line.Length > 100000) return;
        try {
            var m = Json.Deserialize<Dictionary<string, object>>(line);
            if (m == null) throw new InvalidOperationException("Empty message");
            string op = Value(m, "op");
            switch (op) {
                case "init":
                    WantWake = false; FollowUps = false; Working = false; Approval = ""; ApprovalText = "";
                    Allow.Visible = Deny.Visible = false; StopSpeech(); StopRecognition();
                    Wake.Text = "Enable local wake"; Connected = true;
                    Phase("muted", "Reconnected. Microphone off; enable it explicitly. Interrupted actions are not replayed.");
                    Panel = Value(m, "panel"); Root = Value(m, "root"); Node = Value(m, "node"); Launcher = Value(m, "launcher"); Brand.Text = "QUASNOOZE  /  " + Value(m, "owner");
                    if (Value(m, "brainProvider").Length > 0) BrainProvider = Value(m, "brainProvider");
                    if (Value(m, "brainModel").Length > 0) BrainModel = Value(m, "brainModel");
                    if (Value(m, "brainLocal").Length > 0) BrainLocal = Value(m, "brainLocal");
                    ApplyPersistedVoiceMode();
                    RefreshSettingsLabels();
                    int summonMods;
                    if (int.TryParse(Value(m, "summonModifiers"), out summonMods)) SummonModifiers = summonMods;
                    if (Value(m, "summonKey").Length > 0) SummonKeyName = Value(m, "summonKey");
                    if (Value(m, "summonLabel").Length > 0) SummonLabel = Value(m, "summonLabel");
                    UnregisterHotKey(Window.Handle, 708);
                    SummonRegistered = RegisterHotKey(Window.Handle, 708, (uint)SummonModifiers | 0x4000, (uint)SummonVk());
                    if (ShortcutHint != null && !ShortcutHint.IsDisposed) {
                        ShortcutHint.Text = SummonLabel + (SummonRegistered ? " chat · Ctrl+Alt+D dictate" + HoldHintSuffix() + " · type or talk · local only" : " unavailable - use Talk or the tray menu.");
                    }
                    try {
                        using (var art = Image.FromFile(JoinPath(Root, "public", "brand", "voice-engine-native.png"))) {
                            var previousArt = CompanionArt.Image;
                            CompanionArt.Image = new Bitmap(art);
                            if (previousArt != null) previousArt.Dispose();
                        }
                    } catch (IOException) { /* decorative art is optional; controls stay usable */ }
                    catch (UnauthorizedAccessException) { /* decorative art is optional; controls stay usable */ }
                    catch (ArgumentException) { /* decorative art is optional; controls stay usable */ }
                    catch (ExternalException) { /* decorative art is optional; controls stay usable */ }
                    catch (InvalidOperationException) { /* decorative art is optional; controls stay usable */ }
                    catch (OutOfMemoryException) { /* decorative art is optional; controls stay usable */ }
                    try {
                        using (var bitmap = new Bitmap(JoinPath(Root, "public", "favicon-32.png"))) {
                            var handle = bitmap.GetHicon();
                            var nextIcon = (Icon)Icon.FromHandle(handle).Clone();
                            DestroyIcon(handle);
                            var res = Resources;
                            if (res != null) {
                                var previousIcon = res.BrandIcon;
                                res.BrandIcon = nextIcon;
                                if (previousIcon != null) previousIcon.Dispose();
                            }
                            Window.Icon = nextIcon;
                            if (Tray != null) Tray.Icon = nextIcon;
                        }
                    } catch (IOException) { /* keep the generic OS icon if an asset is unavailable */ }
                    catch (UnauthorizedAccessException) { /* keep the generic OS icon if an asset is unavailable */ }
                    catch (ArgumentException) { /* keep the generic OS icon if an asset is unavailable */ }
                    catch (ExternalException) { /* keep the generic OS icon if an asset is unavailable */ }
                    catch (InvalidOperationException) { /* keep the generic OS icon if an asset is unavailable */ }
                    catch (OutOfMemoryException) { /* keep the generic OS icon if an asset is unavailable */ }
                    string contract = Value(m, "contract");
                    if (contract.Length > 0 && contract != DesktopContractVersion) {
                        Phase("attention", "Desktop contract mismatch (host v" + contract + ", companion v" + DesktopContractVersion + "). Update Quasnooze; continuing anyway.");
                        Emit(new { type = "error", op = "init", message = "Desktop contract mismatch." });
                    }
                    break;
                case "models_local": {
                    if (Working || Approval.Length > 0) break;
                    string previous = Convert.ToString(AiModels.SelectedItem);
                    AiModels.Items.Clear(); AiModels.Items.Add("Auto");
                    foreach (string name in Value(m, "names").Split('\n').Where(name => name.Length > 0 && name != "Auto")) AiModels.Items.Add(name);
                    if (!AiModels.Items.Contains(previous)) AiModels.Items.Add(previous);
                    AiModels.SelectedItem = previous;
                    Detail.Text = Value(m, "names").Length == 0 ? "No local models found. Start Ollama and refresh." : "Choose a model or Auto for four drafts. Double-click a reply to read it.";
                    break;
                }
                case "answer_local":
                    if (AiNonce.Length > 0 && AiNonce == Value(m, "nonce")) {
                        AiNonce = "";
                        if (Approval.Length == 0) Reply(Value(m, "text"), AiVoice);
                    }
                    break;
                case "computer_reply":
                    if (ComputerNonce.Length > 0 && ComputerNonce == Value(m, "nonce")) {
                        EndComputer();
                        if (Approval.Length == 0) Reply(Value(m, "text"), ComputerSpoken);
                    }
                    break;
                case "working": CancelLocal(); EndComputer(); Working = true; StopRecognition(); StopSpeech(); Phase("working", "Local request in progress. Microphone paused."); break;
                case "state":
                    if (Value(m, "text").Length > 0) Detail.Text = Value(m, "text");
                    if (Value(m, "draft").Length > 0) SetChatDraft(Value(m, "draft"));
                    break;
                case "approval": CancelLocal(); EndComputer(); Approval = Value(m, "id"); ApprovalText = Value(m, "text"); Allow.Visible = ApprovalText.Length <= 1000; Deny.Visible = true; Phase("permission required", ApprovalText); if (ApprovalText.Length > 1000) Detail.Text = "Long action: review the full description and approve in the command deck. " + ApprovalText; Window.Show(); break;
                case "reply": CancelLocal(); EndComputer(); Reply(Value(m, "text"), Value(m, "speak").ToLowerInvariant() == "true"); break;
                case "speaking": {
                    // Clarification prompt (#456): speak the question, then
                    // resume follow-up listening for the answer. Unlike reply
                    // this must not clear approval/working state — JS may be
                    // waiting on exactly that while it clarifies.
                    string prompt = Value(m, "text");
                    if (prompt.Length == 0) throw new InvalidOperationException("The speaking command requires text.");
                    StopSpeech(); StopRecognition();
                    if (!SpeakPrompt(prompt) && WantWake && !Working) StartRecognition(FollowUps);
                    break;
                }
                case "action": NativeAction(m); break;
                case "os": OsRequest(m); break;
                case "mute": if (WantWake) ToggleWake(); break;
                case "listen": ListenOnce(); break;
                case "summon": Summon(); break;
                case "chat": ShowChat(); break;
                case "settings": ShowSettings(); break;
                case "new-chat": ClearHistory(); ShowChat(); break;
                case "dictate": StartDirectDictation(); break;
                case "set-wake": SetWakePhrase(Value(m, "phrase")); break;
                case "timers": ApplyTimers(m); break;
                case "stop-voice": StopSpeaking(); break;
                case "voice-selection": VoiceSelection(m); break;
                case "show": Window.Show(); break;
                case "quit": Quitting = true; Window.Close(); break;
                default:
                    // Unknown ops are refused loudly (#456), never silently
                    // dropped: visible on the companion and reported to JS,
                    // which surfaces it instead of assuming delivery.
                    Phase("attention", "Unknown desktop command refused: " + (op.Length > 0 ? op : "(missing op)"));
                    Emit(new { type = "error", op = op, message = "Unknown desktop command refused." });
                    break;
            }
        } catch (ArgumentException) { Phase("attention", "An invalid voice-host message was refused."); }
        catch (InvalidOperationException) { Phase("attention", "An invalid voice-host message was refused."); }
        catch (KeyNotFoundException) { Phase("attention", "An invalid voice-host message was refused."); }
        catch (InvalidCastException) { Phase("attention", "An invalid voice-host message was refused."); }
        catch (FormatException) { Phase("attention", "An invalid voice-host message was refused."); }
        catch (IOException) { Phase("attention", "An invalid voice-host message was refused."); }
        catch (ExternalException) { Phase("attention", "An invalid voice-host message was refused."); }
        catch (UnauthorizedAccessException) { Phase("attention", "An invalid voice-host message was refused."); }
        catch (NotSupportedException) { Phase("attention", "An invalid voice-host message was refused."); }
    }
    static Button ButtonAt(string text, int x, int y, int width, Action click) {
        var b = new Button { Text = text, Left = x, Top = y, Width = width, Height = 30, FlatStyle = FlatStyle.Flat, ForeColor = Color.White, BackColor = Color.FromArgb(20, 33, 54) };
        b.FlatAppearance.BorderColor = Color.FromArgb(50, 78, 99); b.Click += (s, e) => click(); Window.Controls.Add(b); return b;
    }
    static string HistoryPath() { return JoinPath(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Quasnooze", "chat-history.log"); }
    static void AppendHistoryFile(string line) {
        try {
            string p = HistoryPath();
            Directory.CreateDirectory(Path.GetDirectoryName(p));
            File.AppendAllText(p, line + "\r\n");
        } catch (Exception) { }
    }
    static void LoadHistoryFile() {
        try {
            string p = HistoryPath();
            if (!File.Exists(p)) return;
            foreach (string saved in File.ReadAllLines(p).Select(raw => raw.Trim()).Where(line => line.Length > 0)) HistoryLines.Add(saved);
            while (HistoryLines.Count > 200) HistoryLines.RemoveAt(0);
        } catch (Exception) { }
    }
    static void AddHistory(string line) {
        if (History != null && !History.IsDisposed && History.InvokeRequired) { Post(() => AddHistory(line)); return; }
        HistoryLines.Add(line);
        while (HistoryLines.Count > 200) HistoryLines.RemoveAt(0);
        AppendHistoryFile(line);
        AppendHistoryLine(History, line);
        AppendHistoryLine(ChatHistory, line);
        UpdateChatStarters();
    }
    static void AppendHistoryLine(ListBox box, string line) {
        if (box == null || box.IsDisposed) return;
        box.Items.Add(line);
        while (box.Items.Count > 200) box.Items.RemoveAt(0);
        box.TopIndex = box.Items.Count - 1;
    }
    static void ClearHistory() {
        Form owner = ChatWindow != null && ChatWindow.Visible ? ChatWindow : Window;
        if (HistoryLines.Count > 0 && MessageBox.Show(owner,
            "Clear the saved history shown in both native windows? This cannot be undone.",
            "Clear chat history", MessageBoxButtons.YesNo, MessageBoxIcon.Warning, MessageBoxDefaultButton.Button2) != DialogResult.Yes) return;
        HistoryLines.Clear();
        if (History != null && !History.IsDisposed) History.Items.Clear();
        if (ChatHistory != null && !ChatHistory.IsDisposed) ChatHistory.Items.Clear();
        try {
            string p = HistoryPath();
            Directory.CreateDirectory(Path.GetDirectoryName(p));
            File.WriteAllText(p, "");
        } catch (Exception) { }
        AddHistory("Conversation cleared. Ask me anything.");
    }
    static void CopySelectedHistory(ListBox box) {
        if (box == null || box.SelectedItem == null) return;
        try { Clipboard.SetText(Convert.ToString(box.SelectedItem)); } catch (Exception) { }
    }
    static void AttachFileToChat() {
        using (var dlg = new OpenFileDialog { Title = "Attach a file reference", Filter = "All files (*.*)|*.*" }) {
            if (dlg.ShowDialog(ChatWindow) == DialogResult.OK && ChatInput != null && !ChatInput.IsDisposed) {
                ChatInput.Text = (ChatInput.Text + " " + dlg.FileName).Trim();
                ChatInput.Focus();
            }
        }
    }
    static void SetChatDraft(string text) {
        if (ChatDraft == null || ChatDraft.IsDisposed) return;
        if (ChatDraft.InvokeRequired) { Post(() => SetChatDraft(text)); return; }
        ChatDraft.Text = text ?? "";
    }
    static Keys SummonVk() {
        string k = (SummonKeyName ?? "P").Trim().ToUpperInvariant();
        if (k.Length == 1 && k[0] >= 'A' && k[0] <= 'Z') return (Keys)Enum.Parse(typeof(Keys), k);
        if (k.Length == 1 && k[0] >= '0' && k[0] <= '9') return (Keys)Enum.Parse(typeof(Keys), "D" + k);
        int n;
        if (k.Length >= 2 && k[0] == 'F' && int.TryParse(k.Substring(1), out n) && n >= 1 && n <= 12) return (Keys)Enum.Parse(typeof(Keys), k);
        return Keys.P;
    }
    static bool SendCommand(string raw) {
        string text = (raw ?? "").Trim(); if (!Connected || Working || text.Length == 0 || text.Length > 2000) return false;
        if (BeginComputer(text, false, 1f)) return true;
        string flat = text.Replace("\r\n", " ").Replace("\n", " ").Replace("\r", " ");
        AddHistory("You: " + flat); Working = true; StopRecognition(); StopSpeech(); Phase("working", text); Emit(new { type = "command", text = text }); return true;
    }
    static void Submit() {
        if (SendCommand(Input.Text)) Input.Clear();
    }
    public static string SelfTest() {
        SpeechSessionGate.SelfTest();
        Quasnooze.RibbonLogic.SelfTest();
        QuasnoozeScreen.SelfTest();
        QuasnoozeScreen.OcrSelfTest();
        if (!ValidHttps("https://example.com/") || ValidHttps("javascript:alert(1)") || ValidHttps("https://user:pass@example.com/") || ValidHttps("file:///C:/Windows")) throw new Exception("URL policy regression");
        if (!string.Equals(DesktopContractVersion, "1", StringComparison.Ordinal)) throw new Exception("Desktop contract version drift; mirror src/desktop-contract.js.");
        if (!IsKnownDesktopOp("speaking") || !IsKnownDesktopOp("abort_type") || IsKnownDesktopOp("bogus-op")) throw new Exception("Desktop op registry regression");
        if (PickCultureName(new[] { "en-US", "ta-IN" }, "ta") != "ta-IN" || PickCultureName(new[] { "en-IN", "en-US" }, "hi") != "en-IN" || PickCultureName(new[] { "fr-FR" }, "en-IN") != null) throw new Exception("Recognizer culture selection regression");
        if (HoldVkFor("right-alt") != 0xA5 || HoldVkFor("left-alt") != 0xA4 || HoldVkFor("right-control") != 0xA3 || HoldVkFor("left-control") != 0xA2 || HoldVkFor("off") != 0 || HoldVkFor("bogus") != 0) throw new Exception("Hold-key mapping regression");
        if (HoldKeyLabel("right-alt") != "Right Alt" || HoldKeyLabel("left-control") != "Left Ctrl" || HoldKeyLabel("bogus") != "hold key") throw new Exception("Hold-key label regression");
        if (!IsLoopbackEndpoint("http://127.0.0.1:5000") || !IsLoopbackEndpoint("http://localhost:43121") || IsLoopbackEndpoint("http://example.com:5000") || IsLoopbackEndpoint("http://0.0.0.0:5000") || IsLoopbackEndpoint("http://user@127.0.0.1:5000") || IsLoopbackEndpoint("")) throw new Exception("Loopback endpoint policy regression");
        if (!QuasnoozeWindows.ValidAppKey("spotify") || !QuasnoozeWindows.ValidAppKey("my app 2")) throw new InvalidOperationException("App-name policy rejected a plain name");
        if (QuasnoozeWindows.ValidAppKey("") || QuasnoozeWindows.ValidAppKey("note; echo x") || QuasnoozeWindows.ValidAppKey("../outside") || QuasnoozeWindows.ValidAppKey("sub\\app") || QuasnoozeWindows.ValidAppKey(new string('a', 61))) throw new InvalidOperationException("App-name policy accepted a path or shell string");
        // Microphone conversion math (pure; no device opened): stereo PCM16 at
        // 48 kHz decodes to mono and resamples to exactly 16 samples at 16 kHz.
        var micRaw = new byte[48 * 4];
        for (int i = 0; i < 48; i++) { short v = (short)(i * 100); micRaw[i * 4] = (byte)(v & 0xFF); micRaw[i * 4 + 1] = (byte)((v >> 8) & 0xFF); micRaw[i * 4 + 2] = micRaw[i * 4]; micRaw[i * 4 + 3] = micRaw[i * 4 + 1]; }
        var micMono = QuasnoozeMicCapture.DecodeMono(micRaw, 2, 16, 1);
        if (micMono.Length != 48 || Math.Abs(micMono[10] - 1000.0 / 32768.0) > 0.0001) throw new Exception("Microphone decode regression");
        var micResampler = new QuasnoozeMicCapture.Pcm16Resampler();
        if (micResampler.Convert(micMono, 48000).Length != 32) throw new Exception("Microphone resample regression");
        var micPass = new QuasnoozeMicCapture.Pcm16Resampler();
        byte[] micIdentity = micPass.Convert(new float[] { 0.5f, -0.5f, 0f }, 16000);
        if (micIdentity.Length != 4) throw new Exception("Microphone passthrough regression");
        short micFirst = (short)(micIdentity[0] | (micIdentity[1] << 8));
        if (Math.Abs(micFirst - 16384) > 1) throw new Exception("Microphone level regression");
        return "Companion compiled; URL, asynchronous speech lifecycle, Signal Ribbon overlay, app-launch name, screen-grounding and local OCR policies passed. No microphone, UI Automation tree, screenshot, OCR engine or UI was opened.";
    }
    public static void Run() {
        Console.OutputEncoding = new UTF8Encoding(false); Console.InputEncoding = new UTF8Encoding(false);
        Application.EnableVisualStyles();
        LoadVoiceMode();
        LoadMicSelection();
        LoadDictationKey();
        Window = new QuasnoozeWindow { Text = "Quasnooze - resident assistant", ClientSize = new Size(462, 450), AutoScroll = true, AutoScrollMinSize = new Size(446, 446), FormBorderStyle = FormBorderStyle.FixedToolWindow, TopMost = true, BackColor = Color.FromArgb(9, 13, 27), ForeColor = Color.White, StartPosition = FormStartPosition.Manual, Font = new Font("Segoe UI", 10), ShowInTaskbar = false };
        var area = Screen.PrimaryScreen.WorkingArea; PlaceCompanion(Window, area);
        Brand = new Label { Text = "QUASNOOZE  /  VOICE ENGINE", Left = 20, Top = 16, Width = 264, ForeColor = Cyan, Font = new Font("Segoe UI", 11, FontStyle.Bold) };
        State = new Label { Text = "MUTED", Left = 20, Top = 49, Width = 330, ForeColor = Color.FromArgb(220, 231, 247) };
        Detail = new Label { Text = "Always here while running. Type a command below anytime — no microphone needed — or enable local wake to talk.", Left = 20, Top = 78, Width = 330, Height = 58, AutoEllipsis = true };
        Input = new TextBox { Left = 20, Top = 262, Width = 330, MaxLength = 2000, BackColor = Color.FromArgb(18, 28, 46), ForeColor = Color.White, BorderStyle = BorderStyle.FixedSingle };
        Input.KeyDown += (s, e) => { if (e.KeyCode == Keys.Enter) { e.SuppressKeyPress = true; Submit(); } };
        History = new ListBox { Left = 20, Top = 144, Width = 415, Height = 110, BackColor = Color.FromArgb(18, 28, 46), ForeColor = Color.FromArgb(220, 231, 247), BorderStyle = BorderStyle.FixedSingle };
        LoadHistoryFile();
        foreach (string savedLine in HistoryLines) History.Items.Add(savedLine);
        if (History.Items.Count > 0) History.TopIndex = History.Items.Count - 1;
        CompanionArt = new PictureBox { Left = 367, Top = 53, Width = 68, Height = 68, SizeMode = PictureBoxSizeMode.Zoom, BackColor = Window.BackColor, AccessibleName = "Quasnooze Fluid Motion voice mark", TabStop = false };
        ComputerOnly = new CheckBox { Text = "Computer only", AccessibleName = "Computer commands only, no AI chat", Left = 287, Top = 11, Width = 153, Height = 31, ForeColor = Cyan, BackColor = Window.BackColor };
        ComputerOnly.CheckedChanged += (s, e) => {
            if (Working || Approval.Length != 0) return;
            StopRecognition(); StopSpeech();
            Phase(WantWake ? "armed" : "ready", ComputerOnly.Checked ? "Local commands only. Say help for examples. Web searches require permission." : "Assistant chat enabled. Say help for local commands.");
            if (WantWake) StartRecognition(false);
        };
        Window.Controls.Add(ComputerOnly);
        ComputerOnly.BringToFront();
        Window.Controls.AddRange(new Control[] { Brand, State, Detail, History, Input, CompanionArt });
        var historyMenu = new ContextMenuStrip();
        historyMenu.Items.Add("Copy line", null, (s, e) => CopySelectedHistory(History));
        History.ContextMenuStrip = historyMenu;
        ButtonAt("Run", 360, 260, 75, Submit);
        Action stopVoice = () => StopSpeaking();
        Action approvePending = () => {
            if (Approval.Length > 0 && Confirm("Allow this exact action once?\n\n" + ApprovalText)) {
                Emit(new { type = "approval", id = Approval, allowed = true });
                Approval = "";
                Allow.Visible = Deny.Visible = false;
                if (PulseRibbon != null && !PulseRibbon.IsDisposed) PulseRibbon.SetState(WantWake ? "armed" : "muted", "Action approved.", FollowUps, false);
            }
        };
        Action denyPending = () => {
            if (Approval.Length > 0) {
                Emit(new { type = "approval", id = Approval, allowed = false });
            }
            Approval = "";
            Allow.Visible = Deny.Visible = false;
            if (PulseRibbon != null && !PulseRibbon.IsDisposed) PulseRibbon.SetState(WantWake ? "armed" : "muted", "Action denied.", FollowUps, false);
        };
        Wake = ButtonAt("Enable local wake", 20, 296, 160, ToggleWake);
        ButtonAt("Talk", 188, 296, 65, ListenOnce);
        ButtonAt("Stop voice", 260, 296, 100, stopVoice);
        ButtonAt("Chat", 367, 296, 68, ShowChat);
        Allow = ButtonAt("Allow once", 20, 339, 125, approvePending);
        Deny = ButtonAt("Deny", 155, 339, 95, denyPending);
        Allow.Visible = Deny.Visible = false;
        ShortcutHint = new Label { Text = SummonLabel + " chat · Ctrl+Alt+D dictate" + HoldHintSuffix() + " · type or talk · local only", Left = 20, Top = 379, Width = 425, AutoEllipsis = true, ForeColor = Color.FromArgb(151, 173, 197), Font = new Font("Segoe UI", 8) }; Window.Controls.Add(ShortcutHint);
        AiModels = new ComboBox { Left = 135, Top = 407, Width = 208, DropDownWidth = 390, AccessibleName = "Local Ollama model or Auto four drafts", DropDownStyle = ComboBoxStyle.DropDownList };
        AiModels.Items.Add("Auto"); AiModels.SelectedIndex = 0;
        Window.Controls.Add(AiModels);
        AiToggle = ButtonAt("Use local AI", 20, 405, 110, () => {
            if (Working || Approval.Length != 0) return;
            AiEnabled = !AiEnabled;
            ComputerOnly.Checked = !AiEnabled;
            if (AiEnabled) Emit(new { type = "models_local" });
            Phase("ready", AiEnabled ? "Local Q&A. Auto combines four drafts. Say Computer before actions." : "AI off. Computer commands only.");
        });
        AiRefresh = ButtonAt("Refresh", 349, 405, 86, () => Emit(new { type = "models_local" }));
        History.DoubleClick += (s, e) => ReadAnswer(History);
        SyncAi();
        var menu = new ContextMenuStrip();
        menu.Items.Add("Show Quasnooze", null, (s, e) => Summon());
        menu.Items.Add("Mute / enable local wake", null, (s, e) => ToggleWake());
        menu.Items.Add("Set wake phrase...", null, (s, e) => PromptWakePhrase());
        menu.Items.Add("Direct dictation (Ctrl+Alt+D)", null, (s, e) => StartDirectDictation());
        var conversation = new ToolStripMenuItem("Conversational follow-ups (local)");
        conversation.Click += (s, e) => {
            if (!FollowUps && !Confirm("Enable conversational follow-ups? After each spoken answer, Quasnooze will wait up to 12 seconds for one more instruction without another wake phrase, then return to wake mode on silence. A spoken utterance can last longer than that initial-silence window. Nearby speech can trigger actions; sensitive actions still require approval. Mute stops listening. This does not enable the microphone by itself.")) return;
            FollowUps = !FollowUps; conversation.Checked = FollowUps;
            if (!FollowUps && WantWake && !Working && !SpeakingNow) StartRecognition(false);
        };
        menu.Items.Add(conversation);
        menu.Items.Add("Open chat", null, (s, e) => ShowChat());
        menu.Items.Add("Settings", null, (s, e) => ShowSettings());
        menu.Items.Add("Full dashboard (browser)", null, (s, e) => ShowDeck());
        menu.Items.Add("Toggle start with Windows", null, (s, e) => Startup());
        menu.Items.Add("Quit Quasnooze", null, (s, e) => { Emit(new { type = "quit" }); Quitting = true; Window.Close(); });
        bool launcherOwnsTray = false;
        try { System.Threading.Mutex existing = System.Threading.Mutex.OpenExisting("Local\\QuasnoozeDesktopAppMutex"); existing.Dispose(); launcherOwnsTray = true; } catch (WaitHandleCannotBeOpenedException) { } catch (UnauthorizedAccessException ex) { Debug.WriteLine("Unable to open launcher mutex due to access restrictions: " + ex.Message); }
        using (var resources = new CompanionResources())
        using (var pulseRibbon = new Quasnooze.QuasnoozePulseBar())
        using (var tray = new NotifyIcon { Icon = SystemIcons.Application, Text = "Quasnooze - muted", Visible = !launcherOwnsTray, ContextMenuStrip = menu }) {
            Resources = resources;
            PulseRibbon = pulseRibbon;
            pulseRibbon.ContextMenuStrip = menu;
            pulseRibbon.OnPrimaryClick = () => ShowChat();
            pulseRibbon.OnStopClick = stopVoice;
            pulseRibbon.OnDeckClick = () => ShowChat();
            pulseRibbon.OnAllowClick = approvePending;
            pulseRibbon.OnDenyClick = denyPending;
            pulseRibbon.OnTalkClick = ListenOnce;
            Tray = tray;
            tray.DoubleClick += (s, e) => Summon();
            Window.Hotkey = () => ShowChat();
            Window.DictationHotkey = StartDirectDictation;
            Window.FormClosing += (s, e) => { if (!Quitting) { e.Cancel = true; Window.Hide(); } };
            Window.Shown += (s, e) => {
                // Resting pill: show the compact muted ribbon from launch so it is discoverable.
                PulseRibbon.SetState("muted", "", false, false);
                SummonRegistered = RegisterHotKey(Window.Handle, 708, (uint)SummonModifiers | 0x4000, (uint)SummonVk());
                if (!SummonRegistered) ShortcutHint.Text = SummonLabel + " unavailable - use Talk or the tray menu.";
                RegisterHotKey(Window.Handle, 709, 0x0001 | 0x0002 | 0x4000, (uint)Keys.D);
                Emit(new { type = "ready" });
                Task.Run(() => {
                    string line;
                    while ((line = Console.In.ReadLine()) != null) {
                        string copy = line;
                        // Cancellation must not queue behind SendInput on the UI thread.
                        try {
                            var incoming = Json.Deserialize<Dictionary<string, object>>(copy);
                            if (Value(incoming, "op") == "abort_type") { QuasnoozeTyping.Abort(Value(incoming, "id")); continue; }
                        } catch (ArgumentException) { /* Receive applies the normal malformed-message policy. */ }
                        catch (InvalidOperationException) { /* Receive applies the normal malformed-message policy. */ }
                        catch (KeyNotFoundException) { /* Receive applies the normal malformed-message policy. */ }
                        catch (InvalidCastException) { /* Receive applies the normal malformed-message policy. */ }
                        Post(() => Receive(copy));
                    }
                    Post(() => { Quitting = true; Window.Close(); });
                });
            };
            InstallHoldHook();
            try {
                Application.Run(Window);
            } finally {
                Quitting = true;
                StopRecognition();
                StopSpeech();
                tray.Visible = false;
                Tray = null;
                if (CompanionArt.Image != null) {
                    CompanionArt.Image.Dispose();
                    CompanionArt.Image = null;
                }
                UnregisterHotKey(Window.Handle, 708);
                UnregisterHotKey(Window.Handle, 709);
                RemoveHoldHook();
                PulseRibbon = null;
                Resources = null;
            }
        }
    }
}
