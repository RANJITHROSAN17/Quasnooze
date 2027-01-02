using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Windows.Forms;

namespace Quasnooze {

// Original floating Control-Room voice indicator for Quasnooze ("Signal Ribbon").
// Non-activating (WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW), zero WebView/Chromium overhead,
// pure GDI+ double-buffered rendering, and 0% idle CPU once the resting pill
// settles (the animation timer only runs in active modes).
// Wake/visual state NEVER approves sensitive actions: clicking Allow routes through the
// same explicit desktop Confirm(...) dialog as the main QuasnoozeWindow.
public enum RibbonMode {
    Muted,
    Armed,
    Listening,
    Hearing,
    Dictating,
    Working,
    Speaking,
    Approval,
    Alert
}

public static class RibbonLogic {
    // Top-left origin for a ribbon of the given size: centred horizontally on the
    // working area, 10px below its top edge, and kept fully inside it on both axes
    // (an oversized ribbon pins to the working area's origin corner).
    public static Point PlaceOnArea(Rectangle area, int w, int h) {
        int clampedW = Math.Max(1, w);
        int clampedH = Math.Max(1, h);
        int x = area.Left + (area.Width - clampedW) / 2;
        int y = area.Top + 10;
        x = Math.Max(area.Left, Math.Min(x, area.Right - clampedW));
        y = Math.Max(area.Top, Math.Min(y, area.Bottom - clampedH));
        return new Point(x, y);
    }

    public const int CompactWidth = 204;
    public const int CompactHeight = 32;
    public const int ActiveWidth = 432;
    public const int ActiveHeight = 62;
    public const int ApprovalWidth = 480;
    public const int ApprovalHeight = 76;

    // Accent palette aligned with Quasnooze Control Room identity.
    public static readonly Color Obsidian = Color.FromArgb(242, 8, 9, 11);
    public static readonly Color Surface = Color.FromArgb(246, 20, 22, 25);
    public static readonly Color Hairline = Color.FromArgb(52, 62, 74);
    public static readonly Color TextPrimary = Color.FromArgb(238, 244, 250);
    public static readonly Color TextMuted = Color.FromArgb(148, 163, 184);
    public static readonly Color Emerald = Color.FromArgb(77, 255, 181);
    public static readonly Color IceBlue = Color.FromArgb(131, 207, 255);
    public static readonly Color Amber = Color.FromArgb(245, 158, 11);
    public static readonly Color Coral = Color.FromArgb(255, 107, 107);
    public static readonly Color Slate = Color.FromArgb(94, 108, 126);

    public static RibbonMode MapPhase(string phase) {
        string p = (phase ?? "").Trim().ToLowerInvariant();
        if (p.Length == 0 || p == "muted" || p == "muting" || p == "ready" || p == "startup") return RibbonMode.Muted;
        if (p == "armed") return RibbonMode.Armed;
        if (p == "listening") return RibbonMode.Listening;
        if (p == "hearing") return RibbonMode.Hearing;
        if (p == "dictating") return RibbonMode.Dictating;
        if (p == "working") return RibbonMode.Working;
        if (p == "speaking") return RibbonMode.Speaking;
        if (p == "permission required" || p == "approval") return RibbonMode.Approval;
        if (p.IndexOf("voice unavailable", StringComparison.Ordinal) >= 0) return RibbonMode.Muted;
        if (p.IndexOf("error", StringComparison.Ordinal) >= 0
            || p.IndexOf("unavailable", StringComparison.Ordinal) >= 0
            || p.IndexOf("failed", StringComparison.Ordinal) >= 0
            || p.IndexOf("denied", StringComparison.Ordinal) >= 0
            || p == "attention"
            || p == "timeout"
            || p == "rejected") {
            return RibbonMode.Alert;
        }
        return RibbonMode.Muted;
    }

    public static Color AccentFor(RibbonMode mode) {
        switch (mode) {
            case RibbonMode.Armed:
            case RibbonMode.Listening:
            case RibbonMode.Hearing:
            case RibbonMode.Dictating:
                return Emerald;
            case RibbonMode.Working:
            case RibbonMode.Speaking:
                return IceBlue;
            case RibbonMode.Approval:
                return Amber;
            case RibbonMode.Alert:
                return Coral;
            default:
                return Slate;
        }
    }

    public static string LabelFor(RibbonMode mode, bool followUp) {
        switch (mode) {
            case RibbonMode.Armed: return "HEY QUASNOOZE · READY";
            case RibbonMode.Listening: return followUp ? "FOLLOW-UP · LISTENING" : "LISTENING LOCALLY";
            case RibbonMode.Hearing: return "HEARING SPEECH";
            case RibbonMode.Dictating: return "DIRECT DICTATION · FOCUS SAFE";
            case RibbonMode.Working: return "WORKING";
            case RibbonMode.Speaking: return "SPEAKING";
            case RibbonMode.Approval: return "ACTION REQUIRES APPROVAL";
            case RibbonMode.Alert: return "VOICE ATTENTION";
            default: return "MIC MUTED";
        }
    }

    public static string FormatCountdown(long remainingMs) {
        long clamped = remainingMs <= 0 ? 0 : remainingMs;
        long totalSec = (clamped + 999L) / 1000L;
        long hrs = totalSec / 3600L;
        long mins = (totalSec % 3600L) / 60L;
        long secs = totalSec % 60L;
        if (hrs > 0) return hrs + ":" + mins.ToString("00") + ":" + secs.ToString("00");
        return mins.ToString("00") + ":" + secs.ToString("00");
    }

    public static Size TargetSizeFor(RibbonMode mode, bool hovered, bool hasTimer) {
        switch (mode) {
            case RibbonMode.Armed:
                int extra = hasTimer ? 66 : 0;
                return hovered ? new Size(276 + extra, 38) : new Size(CompactWidth + extra, CompactHeight);
            case RibbonMode.Listening:
            case RibbonMode.Hearing:
            case RibbonMode.Dictating:
            case RibbonMode.Working:
            case RibbonMode.Speaking:
            case RibbonMode.Alert:
                return new Size(ActiveWidth + (hasTimer ? 58 : 0), ActiveHeight);
            case RibbonMode.Approval:
                return new Size(ApprovalWidth, ApprovalHeight);
            default:
                return hasTimer ? new Size(146, 30) : new Size(CompactWidth, CompactHeight);
        }
    }

    public static Size TargetSizeFor(RibbonMode mode, bool hovered) {
        return TargetSizeFor(mode, hovered, false);
    }

    public static bool ShouldBeVisible(RibbonMode mode, bool hasTimer) {
        // Every mode is visible. Muted rests as a compact pill so the ribbon is
        // discoverable from launch (click it to talk); the animation timer is
        // still gated by NeedsAnimation, so the resting pill costs 0% CPU
        // once it settles. hasTimer only changes the resting pill's width.
        return true;
    }

    public static bool ShouldBeVisible(RibbonMode mode) {
        return ShouldBeVisible(mode, false);
    }

    public static bool NeedsAnimation(RibbonMode mode) {
        return mode == RibbonMode.Listening
            || mode == RibbonMode.Hearing
            || mode == RibbonMode.Dictating
            || mode == RibbonMode.Working
            || mode == RibbonMode.Speaking;
    }

    public static string ClampText(string text, int maxChars) {
        if (maxChars <= 0) return "";
        string clean = (text ?? "").Replace('\r', ' ').Replace('\n', ' ').Trim();
        while (clean.IndexOf("  ", StringComparison.Ordinal) >= 0) clean = clean.Replace("  ", " ");
        if (clean.Length <= maxChars) return clean;
        if (maxChars <= 1) return clean.Substring(0, maxChars);
        return clean.Substring(0, maxChars - 1).TrimEnd() + "\u2026";
    }

    public static float NormalizeAudio(int audioLevel) {
        if (audioLevel <= 0) return 0f;
        if (audioLevel >= 100) return 1f;
        return audioLevel / 100f;
    }

    public static float SmoothValue(float current, float target, float factor) {
        if (factor <= 0f) return current;
        if (factor >= 1f) return target;
        float next = current + (target - current) * factor;
        return Math.Abs(next - target) < 0.004f ? target : next;
    }

    // Pure symmetric 9-bar harmonic profile shaped by live mic amplitude + phase angle.
    // Returns 0..1 values; stays flat (0.12) when silent so idle never fakes activity.
    public static float[] SampleWaveBars(RibbonMode mode, float audio, double phaseRad, int count) {
        if (count <= 0) return new float[0];
        float[] bars = new float[count];
        float mid = (count - 1) / 2f;
        for (int i = 0; i < count; i++) {
            float dist = Math.Abs(i - mid) / Math.Max(1f, mid);
            float envelope = 1f - dist * 0.52f;
            float v = 0.12f;
            if (mode == RibbonMode.Listening || mode == RibbonMode.Hearing || mode == RibbonMode.Dictating) {
                float energy = mode == RibbonMode.Hearing ? Math.Max(0.28f, audio) : audio;
                float ripple = 0.72f + 0.28f * (float)Math.Sin(phaseRad * 2.2 + i * 0.9);
                v = 0.14f + energy * envelope * ripple * 0.86f;
            } else if (mode == RibbonMode.Speaking) {
                float wave = 0.5f + 0.5f * (float)Math.Sin(phaseRad * 3.1 + i * 0.85);
                float cross = 0.5f + 0.5f * (float)Math.Cos(phaseRad * 1.9 - i * 0.65);
                v = 0.18f + (wave * 0.55f + cross * 0.45f) * envelope * 0.72f;
            } else if (mode == RibbonMode.Working) {
                float sweep = (float)Math.Sin(phaseRad * 2.6 - i * 0.55);
                v = 0.16f + Math.Max(0f, sweep) * envelope * 0.48f;
            }
            if (v < 0.08f) v = 0.08f;
            if (v > 1f) v = 1f;
            bars[i] = v;
        }
        return bars;
    }

    public static void SelfTest() {
        if (MapPhase("muted") != RibbonMode.Muted) throw new InvalidOperationException("Ribbon muted map regression");
        if (MapPhase("armed") != RibbonMode.Armed) throw new InvalidOperationException("Ribbon armed map regression");
        if (MapPhase("listening") != RibbonMode.Listening) throw new InvalidOperationException("Ribbon listening map regression");
        if (MapPhase("hearing") != RibbonMode.Hearing) throw new InvalidOperationException("Ribbon hearing map regression");
        if (MapPhase("working") != RibbonMode.Working) throw new InvalidOperationException("Ribbon working map regression");
        if (MapPhase("speaking") != RibbonMode.Speaking) throw new InvalidOperationException("Ribbon speaking map regression");
        if (MapPhase("permission required") != RibbonMode.Approval) throw new InvalidOperationException("Ribbon approval map regression");
        if (MapPhase("voice unavailable") != RibbonMode.Muted) throw new InvalidOperationException("Ribbon voice-down silent-pill regression");
        if (MapPhase("startup failed") != RibbonMode.Alert) throw new InvalidOperationException("Ribbon failed map regression");
        if (MapPhase("ready") != RibbonMode.Muted) throw new InvalidOperationException("Ribbon ready muted-pill regression");

        if (!ShouldBeVisible(RibbonMode.Muted)) throw new InvalidOperationException("Muted ribbon must show its resting pill");
        if (!ShouldBeVisible(RibbonMode.Armed)) throw new InvalidOperationException("Armed ribbon must show visible mic indicator");
        if (!ShouldBeVisible(RibbonMode.Approval)) throw new InvalidOperationException("Approval ribbon must be visible");

        if (NeedsAnimation(RibbonMode.Muted) || NeedsAnimation(RibbonMode.Armed) || NeedsAnimation(RibbonMode.Approval)) {
            throw new InvalidOperationException("Idle/armed/approval states must not spin animation timer");
        }
        if (!NeedsAnimation(RibbonMode.Listening) || !NeedsAnimation(RibbonMode.Speaking) || !NeedsAnimation(RibbonMode.Working)) {
            throw new InvalidOperationException("Active states must animate");
        }

        if (AccentFor(RibbonMode.Listening) != Emerald) throw new InvalidOperationException("Listening accent must be Emerald");
        if (AccentFor(RibbonMode.Working) != IceBlue) throw new InvalidOperationException("Working accent must be Ice Blue");
        if (AccentFor(RibbonMode.Approval) != Amber) throw new InvalidOperationException("Approval accent must be Amber");
        if (AccentFor(RibbonMode.Alert) != Coral) throw new InvalidOperationException("Alert accent must be Coral");

        const float audioNormEpsilon = 1e-6f;
        if (Math.Abs(NormalizeAudio(-5) - 0f) > audioNormEpsilon ||
            Math.Abs(NormalizeAudio(140) - 1f) > audioNormEpsilon ||
            Math.Abs(NormalizeAudio(50) - 0.5f) > audioNormEpsilon) {
            throw new InvalidOperationException("Audio normalization clamp regression");
        }
        if (ClampText("hello   \n world", 20) != "hello world") throw new InvalidOperationException("Clamp whitespace regression");
        if (ClampText("abcdefghijklmnopqrstuvwxyz", 8).Length != 8) throw new InvalidOperationException("Clamp length regression");

        float[] quiet = SampleWaveBars(RibbonMode.Listening, 0f, 0.5, 9);
        float[] loud = SampleWaveBars(RibbonMode.Hearing, 0.9f, 0.5, 9);
        if (quiet.Length != 9 || loud.Length != 9) throw new InvalidOperationException("Wave bar count regression");
        if (loud[4] <= quiet[4]) throw new InvalidOperationException("Loud speech must raise center waveform bar");

        Size compact = TargetSizeFor(RibbonMode.Armed, false);
        Size peek = TargetSizeFor(RibbonMode.Armed, true);
        Size active = TargetSizeFor(RibbonMode.Listening, false);
        Size approval = TargetSizeFor(RibbonMode.Approval, false);
        Size restingPill = TargetSizeFor(RibbonMode.Muted, false);
        if (restingPill.Width != CompactWidth || restingPill.Height != CompactHeight) {
            throw new InvalidOperationException("Muted ribbon must rest as a compact pill");
        }
        if (compact.Width >= peek.Width || peek.Width >= active.Width || active.Height >= approval.Height) {
            throw new InvalidOperationException("Ribbon progressive sizing regression");
        }
        if (MapPhase("dictating") != RibbonMode.Dictating || !NeedsAnimation(RibbonMode.Dictating)) {
            throw new InvalidOperationException("Dictating mode mapping regression");
        }
        if (FormatCountdown(0) != "00:00" || FormatCountdown(65000) != "01:05" || FormatCountdown(3661000) != "1:01:01") {
            throw new InvalidOperationException("Timer countdown formatting regression");
        }
        if (!ShouldBeVisible(RibbonMode.Muted, true) || !ShouldBeVisible(RibbonMode.Muted, false)) {
            throw new InvalidOperationException("Muted pill visibility regression");
        }
    }
}

public sealed class QuasnoozePulseBar : Form {
    const int WS_EX_NOACTIVATE = 0x08000000;
    const int WS_EX_TOOLWINDOW = 0x00000080;

    readonly Timer TickTimer;
    readonly Timer CountdownTimer;
    readonly Font LabelFont;
    readonly Font DetailFont;
    readonly Font ChipFont;

    RibbonMode Mode = RibbonMode.Muted;
    string DetailText = "";
    string WakeLabel = "HEY QUASNOOZE";
    string TimerLabel = "";
    long TimerEndsAtMs;
    bool FollowUp;
    bool AllowVisible;
    bool VoiceDown;
    bool Hovered;
    int DeckUnread;
    long DeckFlashUntilMs;
    float TargetAudio;
    float SmoothedAudio;
    float CurWidth = RibbonLogic.CompactWidth;
    float CurHeight;
    float TargetWidth = RibbonLogic.CompactWidth;
    float TargetHeight;
    double PhaseRad;
    int HoverChip = -1; // 0=primary(aperture), 1=stop, 2=deck, 3=allow, 4=deny, 5=talk

    Rectangle ApertureRect = Rectangle.Empty;
    Rectangle StopRect = Rectangle.Empty;
    Rectangle DeckRect = Rectangle.Empty;
    Rectangle AllowRect = Rectangle.Empty;
    Rectangle DenyRect = Rectangle.Empty;
    Rectangle TalkRect = Rectangle.Empty;

    public Action OnPrimaryClick;
    public Action OnStopClick;
    public Action OnDeckClick;
    public Action OnAllowClick;
    public Action OnDenyClick;
    public Action OnTalkClick;

    public QuasnoozePulseBar() {
        FormBorderStyle = FormBorderStyle.None;
        StartPosition = FormStartPosition.Manual;
        TopMost = true;
        ShowInTaskbar = false;
        DoubleBuffered = true;
        BackColor = Color.FromArgb(8, 9, 11);
        Text = "Quasnooze Signal Ribbon";
        AccessibleName = "Quasnooze floating voice indicator";
        Width = RibbonLogic.CompactWidth;
        Height = 0;

        SetStyle(ControlStyles.AllPaintingInWmPaint | ControlStyles.UserPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.ResizeRedraw, true);

        LabelFont = new Font("Segoe UI", 8.2f, FontStyle.Bold);
        DetailFont = new Font("Segoe UI", 9f, FontStyle.Regular);
        ChipFont = new Font("Segoe UI", 8f, FontStyle.Bold);

        TickTimer = new Timer { Interval = 16 };
        TickTimer.Tick += OnTick;
        CountdownTimer = new Timer { Interval = 1000 };
        CountdownTimer.Tick += OnCountdownTick;

        MouseMove += OnRibbonMouseMove;
        MouseEnter += (s, e) => { Hovered = true; Retarget(); };
        MouseLeave += (s, e) => { Hovered = false; HoverChip = -1; Retarget(); Invalidate(); };
        MouseClick += OnRibbonMouseClick;
    }

    protected override bool ShowWithoutActivation { get { return true; } }

    protected override CreateParams CreateParams {
        get {
            CreateParams cp = base.CreateParams;
            cp.ExStyle |= WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW;
            return cp;
        }
    }

    public void SetState(string phase, string detail, bool followUp, bool allowVisible) {
        if (IsDisposed) return;
        RibbonMode next = RibbonLogic.MapPhase(phase);
        Mode = next;
        FollowUp = followUp;
        AllowVisible = allowVisible;
        VoiceDown = phase != null && phase.IndexOf("voice unavailable", StringComparison.OrdinalIgnoreCase) >= 0;
        DetailText = RibbonLogic.ClampText(detail, 110);
        if (!RibbonLogic.NeedsAnimation(Mode)) TargetAudio = 0f;
        Retarget();
        Invalidate();
    }

    public void SetWakePhrase(string phrase) {
        if (IsDisposed) return;
        string clean = RibbonLogic.ClampText((phrase ?? "hey quasnooze").ToUpperInvariant(), 24);
        WakeLabel = clean.Length > 0 ? clean : "HEY QUASNOOZE";
        Invalidate();
    }

    static long NowUnixMs() {
        return (long)(DateTime.UtcNow - new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc)).TotalMilliseconds;
    }

    bool HasActiveTimer() {
        return TimerEndsAtMs > NowUnixMs();
    }

    public void SetTimerChip(string label, long endsAtUnixMs) {
        if (IsDisposed) return;
        TimerLabel = RibbonLogic.ClampText(label, 14);
        TimerEndsAtMs = endsAtUnixMs;
        if (HasActiveTimer()) {
            if (!CountdownTimer.Enabled) CountdownTimer.Start();
        } else {
            TimerEndsAtMs = 0;
            TimerLabel = "";
            CountdownTimer.Stop();
        }
        Retarget();
        Invalidate();
    }

    /// <summary>Unread count on the Deck chip — the chat window was docked, not closed.</summary>
    public void SetDeckUnread(int count) {
        if (IsDisposed) return;
        int next = Math.Max(0, count);
        if (next == DeckUnread) return;
        DeckUnread = next;
        Invalidate();
    }

    /// <summary>Brief accent pulse so a docked chat window is discoverable again.</summary>
    public void FlashDeck() {
        if (IsDisposed) return;
        DeckFlashUntilMs = NowUnixMs() + 2500;
        if (!TickTimer.Enabled) TickTimer.Start();
        Invalidate();
    }

    bool DeckFlashActive() {
        return NowUnixMs() < DeckFlashUntilMs;
    }

    void OnCountdownTick(object sender, EventArgs e) {
        if (IsDisposed) { CountdownTimer.Stop(); return; }
        if (!HasActiveTimer()) {
            TimerEndsAtMs = 0;
            TimerLabel = "";
            CountdownTimer.Stop();
            Retarget();
        }
        Invalidate();
    }

    public void SetAudioLevel(int level) {
        if (IsDisposed) return;
        TargetAudio = RibbonLogic.NormalizeAudio(level);
        if (Visible && !TickTimer.Enabled && RibbonLogic.NeedsAnimation(Mode)) TickTimer.Start();
    }

    void Retarget() {
        bool hasTimer = HasActiveTimer();
        Size target = RibbonLogic.TargetSizeFor(Mode, Hovered, hasTimer);
        TargetWidth = target.Width;
        TargetHeight = target.Height;
        if (RibbonLogic.ShouldBeVisible(Mode, hasTimer)) {
            if (!Visible) {
                if (CurHeight < 4f) CurHeight = Math.Max(8f, TargetHeight * 0.35f);
                ApplyBounds((int)Math.Round(CurWidth), (int)Math.Round(CurHeight));
                Show();
            }
            if (!TickTimer.Enabled) TickTimer.Start();
        } else if (Visible && !TickTimer.Enabled) TickTimer.Start();
    }

    void ApplyBounds(int w, int h) {
        int clampedW = Math.Max(1, w);
        int clampedH = Math.Max(1, h);
        // Place on the monitor under the pointer, not the primary display, so the
        // ribbon shows where the user is working. WorkingArea excludes the taskbar.
        Rectangle area = Screen.FromPoint(Cursor.Position).WorkingArea;
        Point origin = RibbonLogic.PlaceOnArea(area, clampedW, clampedH);
        SetBounds(origin.X, origin.Y, clampedW, clampedH);
        using (GraphicsPath regionPath = CreateRoundRect(new Rectangle(0, 0, clampedW, clampedH), Math.Min(clampedH / 2, 18))) {
            Region old = Region;
            Region = new Region(regionPath);
            if (old != null) old.Dispose();
        }
    }

    void OnTick(object sender, EventArgs e) {
        if (IsDisposed) { TickTimer.Stop(); return; }
        CurWidth = RibbonLogic.SmoothValue(CurWidth, TargetWidth, 0.24f);
        CurHeight = RibbonLogic.SmoothValue(CurHeight, TargetHeight, 0.24f);
        SmoothedAudio = RibbonLogic.SmoothValue(SmoothedAudio, TargetAudio, TargetAudio > SmoothedAudio ? 0.38f : 0.16f);

        bool animating = RibbonLogic.NeedsAnimation(Mode);
        bool hoverPulse = VoiceDown && Mode == RibbonMode.Muted && Hovered;
        if (animating || hoverPulse) {
            PhaseRad += 0.105;
            if (PhaseRad > Math.PI * 200.0) PhaseRad -= Math.PI * 200.0;
        }

        if (!RibbonLogic.ShouldBeVisible(Mode, HasActiveTimer()) && CurHeight <= 2f) {
            TickTimer.Stop();
            Hide();
            CurHeight = 0f;
            return;
        }

        int nextW = (int)Math.Round(CurWidth);
        int nextH = (int)Math.Round(CurHeight);
        if (nextW != Width || nextH != Height) {
            ApplyBounds(nextW, nextH);
        }

        bool settling = Math.Abs(CurWidth - TargetWidth) > 0.5f || Math.Abs(CurHeight - TargetHeight) > 0.5f;
        if (!animating && !hoverPulse && !settling && SmoothedAudio < 0.01f && !DeckFlashActive()) {
            TickTimer.Stop();
        }
        Invalidate();
    }

    protected override void OnPaint(PaintEventArgs e) {
        Graphics g = e.Graphics;
        g.SmoothingMode = SmoothingMode.AntiAlias;
        g.TextRenderingHint = System.Drawing.Text.TextRenderingHint.ClearTypeGridFit;
        g.Clear(Color.FromArgb(8, 9, 11));

        ApertureRect = StopRect = DeckRect = AllowRect = DenyRect = TalkRect = Rectangle.Empty;

        int w = Width;
        int h = Height;
        if (w < 40 || h < 18) return;

        Color accent = RibbonLogic.AccentFor(Mode);
        Rectangle outer = new Rectangle(0, 0, w - 1, h - 1);
        int radius = Math.Min(h / 2, 18);

        using (GraphicsPath bgPath = CreateRoundRect(outer, radius))
        using (LinearGradientBrush bg = new LinearGradientBrush(outer, RibbonLogic.Surface, RibbonLogic.Obsidian, LinearGradientMode.Vertical))
        using (Pen borderPen = new Pen(Color.FromArgb(Mode == RibbonMode.Approval ? 185 : 95, accent), 1.15f)) {
            g.FillPath(bg, bgPath);
            g.DrawPath(borderPen, bgPath);
        }

        // Top subtle hairline highlight
        using (Pen sheen = new Pen(Color.FromArgb(38, 255, 255, 255), 1f)) {
            g.DrawLine(sheen, radius, 1, w - radius, 1);
        }

        // Deck docked-flash: accent ring while the chat window is minimized to the ribbon.
        if (DeckFlashActive()) {
            using (Pen flash = new Pen(accent, 2f)) {
                using (GraphicsPath fp = CreateRoundRect(new Rectangle(1, 1, w - 3, h - 3), radius - 1)) {
                    g.DrawPath(flash, fp);
                }
            }
        }

        if (Mode == RibbonMode.Muted && HasActiveTimer()) {
            PaintTimerOnly(g, w, h);
            return;
        }

        if (Mode == RibbonMode.Muted) {
            PaintCompactMuted(g, w, h, accent);
            return;
        }

        if (Mode == RibbonMode.Armed) {
            PaintCompactArmed(g, w, h, accent);
            return;
        }

        PaintExpanded(g, w, h, accent);
    }

    void PaintTimerOnly(Graphics g, int w, int h) {
        int cy = h / 2;
        using (SolidBrush dot = new SolidBrush(RibbonLogic.Emerald)) {
            g.FillEllipse(dot, 12, cy - 3, 6, 6);
        }
        string countdown = RibbonLogic.FormatCountdown(TimerEndsAtMs - NowUnixMs());
        string label = TimerLabel.Length > 0 ? TimerLabel + " · " + countdown : countdown;
        Rectangle rect = new Rectangle(24, 0, Math.Max(20, w - 34), h);
        TextRenderer.DrawText(g, label, ChipFont, rect, RibbonLogic.TextPrimary,
            TextFormatFlags.VerticalCenter | TextFormatFlags.Left | TextFormatFlags.EndEllipsis | TextFormatFlags.NoPrefix);
        DeckRect = new Rectangle(0, 0, w, h);
    }

    void PaintCompactArmed(Graphics g, int w, int h, Color accent) {
        int cy = h / 2;
        ApertureRect = new Rectangle(8, cy - 10, 20, 20);
        using (SolidBrush halo = new SolidBrush(Color.FromArgb(46, accent)))
        using (SolidBrush core = new SolidBrush(accent)) {
            g.FillEllipse(halo, 10, cy - 8, 16, 16);
            g.FillEllipse(core, 14, cy - 4, 8, 8);
        }
        int rightEdge = w - 22;
        if (HasActiveTimer()) {
            string countdown = RibbonLogic.FormatCountdown(TimerEndsAtMs - NowUnixMs());
            Rectangle chip = new Rectangle(rightEdge - 54, cy - 10, 50, 20);
            PaintChip(g, chip, countdown, RibbonLogic.IceBlue, false, true);
            rightEdge = chip.Left - 6;
        }
        string text = Hovered ? "Click to chat · Talk to speak" : WakeLabel + " · READY";
        Rectangle textRect = new Rectangle(29, 0, Math.Max(10, rightEdge - 29), h);
        TextRenderer.DrawText(g, text, LabelFont, textRect, RibbonLogic.TextPrimary,
            TextFormatFlags.VerticalCenter | TextFormatFlags.Left | TextFormatFlags.EndEllipsis | TextFormatFlags.NoPrefix);

        DeckRect = new Rectangle(w - 28, cy - 10, 20, 20);
        using (Pen chev = new Pen(HoverChip == 2 ? RibbonLogic.TextPrimary : RibbonLogic.TextMuted, 1.5f)) {
            int cx = DeckRect.Left + 10;
            g.DrawLine(chev, cx - 4, cy - 2, cx, cy + 2);
            g.DrawLine(chev, cx, cy + 2, cx + 4, cy - 2);
        }
        PaintDeckBadge(g, DeckRect);
    }

    void PaintDeckBadge(Graphics g, Rectangle rect) {
        if (DeckUnread <= 0) return;
        int dot = Math.Min(rect.Height - 4, 12);
        int dx = rect.Right - dot / 2 - 1;
        int dy = rect.Top - dot / 2 + 1;
        using (SolidBrush b = new SolidBrush(RibbonLogic.Coral)) {
            g.FillEllipse(b, dx - dot / 2, dy - dot / 2, dot, dot);
        }
    }

    void PaintCompactMuted(Graphics g, int w, int h, Color accent) {
        // Resting pill: visible at top-center from launch so the ribbon is
        // discoverable, but visually quiet (dim dot/text, no animation —
        // the tick timer stops once this settles at 0% CPU). A click on the
        // pill routes through OnPrimaryClick (Talk), same as armed.
        int cy = h / 2;
        if (VoiceDown && Hovered) {
            double pulse = 0.5 + 0.5 * Math.Sin(PhaseRad);
            int pr = 8 + (int)Math.Round(pulse * 4.0);
            using (Pen ring = new Pen(RibbonLogic.Amber, 1.5f)) {
                g.DrawEllipse(ring, 16 - pr, cy - pr, pr * 2, pr * 2);
            }
        }
        using (SolidBrush dot = new SolidBrush(VoiceDown ? RibbonLogic.Amber : (Hovered ? RibbonLogic.Emerald : RibbonLogic.TextMuted))) {
            g.FillEllipse(dot, 12, cy - 4, 8, 8);
        }
        string text = VoiceDown ? (Hovered ? "Click to type a command" : "TYPE A COMMAND · CLICK") : (Hovered ? "Click to chat" : WakeLabel + " · MUTED");
        Rectangle textRect = new Rectangle(28, 0, Math.Max(10, w - 52), h);
        TextRenderer.DrawText(g, text, LabelFont, textRect, Hovered ? RibbonLogic.TextPrimary : RibbonLogic.TextMuted,
            TextFormatFlags.VerticalCenter | TextFormatFlags.Left | TextFormatFlags.EndEllipsis | TextFormatFlags.NoPrefix);
        DeckRect = new Rectangle(w - 28, cy - 10, 20, 20);
        using (Pen chev = new Pen(HoverChip == 2 ? RibbonLogic.TextPrimary : RibbonLogic.TextMuted, 1.5f)) {
            int cx = DeckRect.Left + 10;
            g.DrawLine(chev, cx - 4, cy - 2, cx, cy + 2);
            g.DrawLine(chev, cx, cy + 2, cx + 4, cy - 2);
        }
        PaintDeckBadge(g, DeckRect);
    }

    void PaintExpanded(Graphics g, int w, int h, Color accent) {
        int cy = h / 2;
        int apSize = 32;
        int apX = 14;
        int apY = cy - apSize / 2;
        ApertureRect = new Rectangle(apX, apY, apSize, apSize);
        PaintResonantAperture(g, ApertureRect, accent);

        // Reserve right-side action chips
        int rightX = w - 12;
        if (Mode == RibbonMode.Approval) {
            int btnH = 26;
            int btnY = cy - btnH / 2;
            DenyRect = new Rectangle(rightX - 58, btnY, 58, btnH);
            PaintChip(g, DenyRect, "Deny", RibbonLogic.Coral, HoverChip == 4, false);
            rightX = DenyRect.Left - 6;

            if (AllowVisible) {
                AllowRect = new Rectangle(rightX - 66, btnY, 66, btnH);
                PaintChip(g, AllowRect, "Allow", RibbonLogic.Emerald, HoverChip == 3, true);
                rightX = AllowRect.Left - 6;
            } else {
                DeckRect = new Rectangle(rightX - 66, btnY, 66, btnH);
                PaintChip(g, DeckRect, "Review", RibbonLogic.Amber, HoverChip == 2, true, DeckUnread);
                rightX = DeckRect.Left - 6;
            }
        } else {
            int btnH = 24;
            int btnY = cy - btnH / 2;
            DeckRect = new Rectangle(rightX - 48, btnY, 48, btnH);
                PaintChip(g, DeckRect, "Deck", RibbonLogic.TextMuted, HoverChip == 2, false, DeckUnread);
            rightX = DeckRect.Left - 6;

            if (Mode == RibbonMode.Speaking || Mode == RibbonMode.Working) {
                StopRect = new Rectangle(rightX - 50, btnY, 50, btnH);
                PaintChip(g, StopRect, "Stop", RibbonLogic.Coral, HoverChip == 1, true);
                rightX = StopRect.Left - 6;
            } else if (Mode == RibbonMode.Alert) {
                TalkRect = new Rectangle(rightX - 50, btnY, 50, btnH);
                PaintChip(g, TalkRect, "Talk", RibbonLogic.Emerald, HoverChip == 5, true);
                rightX = TalkRect.Left - 6;
            } else {
                // Live 9-bar harmonic waveform on listening/hearing/dictating states
                int waveW = 54;
                int waveX = rightX - waveW;
                PaintWaveBars(g, new Rectangle(waveX, cy - 14, waveW, 28), accent);
                rightX = waveX - 8;
            }
            if (HasActiveTimer()) {
                string countdown = RibbonLogic.FormatCountdown(TimerEndsAtMs - NowUnixMs());
                Rectangle timerRect = new Rectangle(rightX - 52, btnY, 52, btnH);
                PaintChip(g, timerRect, countdown, RibbonLogic.IceBlue, false, true);
                rightX = timerRect.Left - 6;
            }
        }

        // Small inline wave indicator while speaking/working
        if (Mode == RibbonMode.Speaking || Mode == RibbonMode.Working) {
            int waveW = 36;
            int waveX = rightX - waveW;
            if (waveX > ApertureRect.Right + 110) {
                PaintWaveBars(g, new Rectangle(waveX, cy - 11, waveW, 22), accent);
                rightX = waveX - 8;
            }
        }

        int textLeft = ApertureRect.Right + 12;
        int textWidth = Math.Max(40, rightX - textLeft);
        string title = RibbonLogic.LabelFor(Mode, FollowUp);
        string detail = DetailText.Length > 0 ? DetailText : DefaultDetailFor(Mode);

        Rectangle titleRect = new Rectangle(textLeft, 11, textWidth, 16);
        Rectangle detailRect = new Rectangle(textLeft, 29, textWidth, h - 38);

        TextRenderer.DrawText(g, title, LabelFont, titleRect, accent,
            TextFormatFlags.Left | TextFormatFlags.VerticalCenter | TextFormatFlags.EndEllipsis | TextFormatFlags.NoPrefix);
        TextRenderer.DrawText(g, detail, DetailFont, detailRect, RibbonLogic.TextPrimary,
            TextFormatFlags.Left | TextFormatFlags.Top | TextFormatFlags.EndEllipsis | TextFormatFlags.NoPrefix | (Mode == RibbonMode.Approval ? TextFormatFlags.WordBreak : TextFormatFlags.SingleLine));
    }

    static string DefaultDetailFor(RibbonMode mode) {
        switch (mode) {
            case RibbonMode.Listening: return "Speak one command, then pause.";
            case RibbonMode.Hearing: return "Capturing speech locally…";
            case RibbonMode.Dictating: return "Speak to type into your focused app (never presses Enter).";
            case RibbonMode.Working: return "Processing local request…";
            case RibbonMode.Speaking: return "Speaking response locally.";
            case RibbonMode.Approval: return "Click Allow or Deny. Voice never approves risky actions.";
            case RibbonMode.Alert: return "Check microphone permissions or open Deck.";
            default: return "Microphone muted.";
        }
    }

    void PaintResonantAperture(Graphics g, Rectangle rect, Color accent) {
        float cx = rect.Left + rect.Width / 2f;
        float cy = rect.Top + rect.Height / 2f;
        float r = rect.Width / 2f - 2f;

        using (SolidBrush plate = new SolidBrush(Color.FromArgb(26, accent))) {
            g.FillEllipse(plate, rect);
        }
        using (Pen track = new Pen(Color.FromArgb(54, accent), 1.4f)) {
            g.DrawEllipse(track, cx - r, cy - r, r * 2f, r * 2f);
        }

        float startDeg = (float)((PhaseRad * 57.2957795) % 360.0);
        float sweep = Mode == RibbonMode.Working ? 112f : (Mode == RibbonMode.Speaking ? 150f : 210f);
        using (Pen arcPen = new Pen(accent, 2.2f)) {
            arcPen.StartCap = LineCap.Round;
            arcPen.EndCap = LineCap.Round;
            g.DrawArc(arcPen, cx - r, cy - r, r * 2f, r * 2f, startDeg, sweep);
        }

        float coreR = 3.6f + (Mode == RibbonMode.Listening || Mode == RibbonMode.Hearing ? SmoothedAudio * 4.2f : 0f);
        if (Mode == RibbonMode.Speaking) {
            coreR = 4.2f + (float)Math.Abs(Math.Sin(PhaseRad * 2.4)) * 2.4f;
        }
        using (SolidBrush core = new SolidBrush(accent)) {
            g.FillEllipse(core, cx - coreR, cy - coreR, coreR * 2f, coreR * 2f);
        }
    }

    void PaintWaveBars(Graphics g, Rectangle area, Color accent) {
        int count = area.Width >= 48 ? 9 : 5;
        float[] bars = RibbonLogic.SampleWaveBars(Mode, SmoothedAudio, PhaseRad, count);
        float gap = 2.5f;
        float barW = Math.Max(2f, (area.Width - gap * (count - 1)) / count);
        float cy = area.Top + area.Height / 2f;

        for (int i = 0; i < count; i++) {
            float barH = Math.Max(3f, bars[i] * area.Height);
            Color c = (Mode == RibbonMode.Speaking && i % 2 == 0) ? RibbonLogic.Emerald : accent;
            using (SolidBrush b = new SolidBrush(c)) {
                RectangleF r = new RectangleF(area.Left + i * (barW + gap), cy - barH / 2f, barW, barH);
                using (GraphicsPath p = CreateRoundRectF(r, barW / 2f)) {
                    g.FillPath(b, p);
                }
            }
        }
    }

    void PaintChip(Graphics g, Rectangle rect, string label, Color color, bool hovered, bool emphasize, int badge = 0) {
        int alphaBg = hovered ? 62 : (emphasize ? 34 : 18);
        int alphaBorder = hovered ? 220 : (emphasize ? 140 : 85);
        using (GraphicsPath p = CreateRoundRect(rect, 7))
        using (SolidBrush bg = new SolidBrush(Color.FromArgb(alphaBg, color)))
        using (Pen border = new Pen(Color.FromArgb(alphaBorder, color), 1f)) {
            g.FillPath(bg, p);
            g.DrawPath(border, p);
        }
        Color fg = hovered ? RibbonLogic.TextPrimary : (emphasize ? color : RibbonLogic.TextPrimary);
        if (badge > 0) {
            int dot = Math.Min(rect.Height - 6, 10);
            int dx = rect.Right - dot / 2 - 3;
            int dy = rect.Top + dot / 2 + 3;
            using (SolidBrush b = new SolidBrush(RibbonLogic.Coral)) {
                g.FillEllipse(b, dx - dot / 2, dy - dot / 2, dot, dot);
            }
        }
        TextRenderer.DrawText(g, label, ChipFont, rect, fg,
            TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter | TextFormatFlags.NoPrefix);
    }

    static GraphicsPath CreateRoundRect(Rectangle rect, int radius) {
        return CreateRoundRectF(new RectangleF(rect.X, rect.Y, rect.Width, rect.Height), radius);
    }

    static GraphicsPath CreateRoundRectF(RectangleF rect, float radius) {
        GraphicsPath path = new GraphicsPath();
        float d = Math.Max(1f, Math.Min(radius * 2f, Math.Min(rect.Width, rect.Height)));
        path.AddArc(rect.X, rect.Y, d, d, 180, 90);
        path.AddArc(rect.Right - d, rect.Y, d, d, 270, 90);
        path.AddArc(rect.Right - d, rect.Bottom - d, d, d, 0, 90);
        path.AddArc(rect.X, rect.Bottom - d, d, d, 90, 90);
        path.CloseFigure();
        return path;
    }

    int HitChip(Point pt) {
        if (StopRect.Contains(pt)) return 1;
        if (DeckRect.Contains(pt)) return 2;
        if (AllowRect.Contains(pt)) return 3;
        if (DenyRect.Contains(pt)) return 4;
        if (TalkRect.Contains(pt)) return 5;
        if (ApertureRect.Contains(pt)) return 0;
        return -1;
    }

    void OnRibbonMouseMove(object sender, MouseEventArgs e) {
        int hit = HitChip(e.Location);
        if (hit != HoverChip) {
            HoverChip = hit;
            Cursor = hit >= 0 ? Cursors.Hand : Cursors.Default;
            Invalidate();
        }
    }

    void OnRibbonMouseClick(object sender, MouseEventArgs e) {
        if (e.Button == MouseButtons.Right && ContextMenuStrip != null) {
            ContextMenuStrip.Show(this, e.Location);
            return;
        }
        if (e.Button != MouseButtons.Left) return;
        int hit = HitChip(e.Location);
        if (hit == 0 && OnPrimaryClick != null) OnPrimaryClick();
        else if (hit == 1 && OnStopClick != null) OnStopClick();
        else if (hit == 2 && OnDeckClick != null) OnDeckClick();
        else if (hit == 3 && OnAllowClick != null) OnAllowClick();
        else if (hit == 4 && OnDenyClick != null) OnDenyClick();
        else if (hit == 5 && OnTalkClick != null) OnTalkClick();
        else if (Mode == RibbonMode.Armed && OnPrimaryClick != null) OnPrimaryClick();
    }

    protected override void Dispose(bool disposing) {
        if (disposing) {
            TickTimer.Stop();
            TickTimer.Dispose();
            CountdownTimer.Stop();
            CountdownTimer.Dispose();
            LabelFont.Dispose();
            DetailFont.Dispose();
            ChipFont.Dispose();
        }
        base.Dispose(disposing);
    }
}

}
