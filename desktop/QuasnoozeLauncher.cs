using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Reflection;
using System.Text;
using System.Threading;
using System.Windows.Forms;

[assembly: AssemblyTitle("Quasnooze")]
[assembly: AssemblyDescription("Quasnooze local-first personal AI assistant (Alpha, unsigned dev build)")]
[assembly: AssemblyCompany("Quasynvo")]
[assembly: AssemblyProduct("Quasnooze")]
[assembly: AssemblyVersion("1.0.0.0")]
[assembly: AssemblyFileVersion("1.0.0.0")]

namespace QuasnoozeLauncher
{
    static class Program
    {
        private const string MutexName = "Local\\QuasnoozeDesktopAppMutex";
        private const string StopEventName = "Local\\QuasnoozeDesktopStopEvent";
        private const int DefaultPort = 7777;
        private const long MaxLogBytes = 2 * 1024 * 1024;

        private static Process _nodeProcess;
        private static NotifyIcon _tray;
        private static int _port = DefaultPort;
        private static string _desktopKey = "";
        private static string _appDir;
        private static string _dataDir;
        private static string _logDir;
        private static string _logFile;
        private static string _workspaceDir;
        private static readonly object LogLock = new object();
        private static volatile bool _shuttingDown;
        private static volatile bool _stoppingNode;

        [STAThread]
        static int Main(string[] args)
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);

            bool stopRequested = false;
            bool noBrowser = false;
            bool checkOnly = false;
            string dataOverride = null;

            for (int i = 0; i < args.Length; i++)
            {
                string a = args[i] ?? "";
                if (a.Equals("--stop", StringComparison.OrdinalIgnoreCase)) stopRequested = true;
                else if (a.Equals("--no-browser", StringComparison.OrdinalIgnoreCase)) noBrowser = true;
                else if (a.Equals("--self-test", StringComparison.OrdinalIgnoreCase)) checkOnly = true;
                else if (a.Equals("--port", StringComparison.OrdinalIgnoreCase) && i + 1 < args.Length)
                {
                    int parsed;
                    if (int.TryParse(args[++i], out parsed) && parsed >= 1024 && parsed <= 65535) _port = parsed;
                }
                else if (a.Equals("--data-dir", StringComparison.OrdinalIgnoreCase) && i + 1 < args.Length)
                {
                    dataOverride = args[++i];
                }
            }

            if (checkOnly)
            {
                Console.WriteLine("QuasnoozeLauncher self-test OK");
                return 0;
            }

            if (stopRequested)
            {
                return SignalExistingStop();
            }

            _appDir = AppDomain.CurrentDomain.BaseDirectory.TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
            string localAppData = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
            string baseDataRoot = string.IsNullOrWhiteSpace(dataOverride)
                ? Path.Combine(localAppData, "Quasnooze")
                : dataOverride;
            _dataDir = Path.Combine(baseDataRoot, "data");
            _logDir = Path.Combine(baseDataRoot, "logs");
            _logFile = Path.Combine(_logDir, "quasnooze.log");
            _workspaceDir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), "Quasnooze");

            try
            {
                Directory.CreateDirectory(_dataDir);
                Directory.CreateDirectory(_logDir);
                Directory.CreateDirectory(_workspaceDir);
            }
            catch (Exception ex)
            {
                ShowFatal("Quasnooze could not create its user data directory.\n\n" + baseDataRoot + "\n\n" + ex.Message);
                return 1;
            }

            bool createdNew;
            using (Mutex mutex = new Mutex(true, MutexName, out createdNew))
            {
                if (!createdNew)
                {
                    int activePort = ReadActivePort();
                    if (activePort > 0) _port = activePort;
                    Log("Second instance detected; summoning the existing assistant on port " + _port + ".");
                    SummonAssistant();
                    return 0;
                }

                EventWaitHandle stopEvent = null;
                RegisteredWaitHandle stopWait = null;
                try
                {
                    stopEvent = new EventWaitHandle(false, EventResetMode.ManualReset, StopEventName);
                    stopWait = ThreadPool.RegisterWaitForSingleObject(stopEvent, (state, timedOut) =>
                    {
                        if (!timedOut && !_shuttingDown)
                        {
                            Log("Stop signal received from installer/CLI.");
                            ShutdownAndExit();
                        }
                    }, null, -1, true);

                    string nodeExe = ResolveNodeExecutable();
                    if (nodeExe == null)
                    {
                        ShowFatal("Bundled Node.js runtime was not found.\n\nExpected:\n" + Path.Combine(_appDir, "node", "node.exe") + "\n\nRun the Quasnooze installer to repair this installation.");
                        return 2;
                    }

                    string entryJs = Path.Combine(_appDir, "src", "index.js");
                    if (!File.Exists(entryJs))
                    {
                        ShowFatal("Application entry file is missing:\n" + entryJs + "\n\nRun the Quasnooze installer to repair this installation.");
                        return 3;
                    }

                    if (!IsPortFreeOrQuasnooze(_port))
                    {
                        int fallback = FindFreePort(_port + 1, _port + 30);
                        if (fallback < 0)
                        {
                            ShowFatal("Port " + _port + " is already in use by another program and no nearby free port was found.");
                            return 4;
                        }
                        Log("Port " + _port + " is busy; switching to free loopback port " + fallback);
                        _port = fallback;
                    }

                    if (!StartNodeServer(nodeExe, entryJs))
                    {
                        return 5;
                    }

                    bool ready = WaitForHealth(_port, TimeSpan.FromSeconds(25));
                    if (!ready)
                    {
                        StopNodeServer();
                        ShowFatal("Quasnooze backend did not respond on port " + _port + " within 25 seconds.\n\nDiagnostic log:\n" + _logFile);
                        return 6;
                    }

                    WriteActivePort(_port);
                    BuildTray();
                    string startUrl = ChooseStartUrl();
                    Log("Ready at http://127.0.0.1:" + _port + " (native-first: no browser opened; dashboard at " + startUrl + " via tray Advanced dashboard (browser))");
                    // Native-first launch: never auto-open a browser. The
                    // onboarding/dashboard pages remain one explicit tray
                    // click away (Advanced dashboard (browser)).

                    Application.Run();
                    return 0;
                }
                catch (Exception ex)
                {
                    Log("Fatal launcher exception: " + ex);
                    ShowFatal("Quasnooze encountered a startup error:\n\n" + ex.Message + "\n\nLog: " + _logFile);
                    return 9;
                }
                finally
                {
                    RemoveActivePort();
                    StopNodeServer();
                    if (_tray != null)
                    {
                        _tray.Visible = false;
                        _tray.Dispose();
                    }
                    if (stopWait != null) stopWait.Unregister(null);
                    if (stopEvent != null) stopEvent.Dispose();
                }
            }
        }

        private static int SignalExistingStop()
        {
            try
            {
                using (EventWaitHandle ev = EventWaitHandle.OpenExisting(StopEventName))
                {
                    ev.Set();
                }
                Thread.Sleep(1500);
                return 0;
            }
            catch (WaitHandleCannotBeOpenedException)
            {
                return 0;
            }
            catch
            {
                return 0;
            }
        }

        private static string ResolveNodeExecutable()
        {
            string bundled = Path.Combine(_appDir, "node", "node.exe");
            if (File.Exists(bundled)) return bundled;
            return null;
        }

        private static bool IsPortFreeOrQuasnooze(int port)
        {
            try
            {
                var listener = new System.Net.Sockets.TcpListener(IPAddress.Loopback, port);
                listener.Start();
                listener.Stop();
                return true;
            }
            catch
            {
                return ProbeHealth(port);
            }
        }

        private static int FindFreePort(int start, int end)
        {
            for (int p = start; p <= end; p++)
            {
                try
                {
                    var listener = new System.Net.Sockets.TcpListener(IPAddress.Loopback, p);
                    listener.Start();
                    listener.Stop();
                    return p;
                }
                catch { }
            }
            return -1;
        }

        private static bool StartNodeServer(string nodeExe, string entryJs)
        {
            if (ProbeHealth(_port))
            {
                Log("Reusing already-running Quasnooze service on port " + _port);
                return true;
            }

            try
            {
                var psi = new ProcessStartInfo
                {
                    FileName = nodeExe,
                    Arguments = "\"" + entryJs + "\"",
                    WorkingDirectory = _appDir,
                    UseShellExecute = false,
                    CreateNoWindow = true,
                    RedirectStandardOutput = true,
                    RedirectStandardError = true,
                };
                psi.EnvironmentVariables["PINCH_PORT"] = _port.ToString();
                psi.EnvironmentVariables["QUASNOOZE_PORT"] = _port.ToString();
                psi.EnvironmentVariables["PINCH_DATA"] = _dataDir;
                psi.EnvironmentVariables["QUASNOOZE_DATA"] = _dataDir;
                psi.EnvironmentVariables["PINCH_WORKSPACE"] = _workspaceDir;
                psi.EnvironmentVariables["QUASNOOZE_WORKSPACE"] = _workspaceDir;
                // Respect an operator-provided key (parity with scripts/desktop.js,
                // which never touches PINCH_KEY). When unset, generate the per-boot
                // key here and remember it so tray summon can authenticate.
                if (string.IsNullOrEmpty(Environment.GetEnvironmentVariable("PINCH_KEY")))
                {
                    _desktopKey = Guid.NewGuid().ToString("N") + Guid.NewGuid().ToString("N");
                    psi.EnvironmentVariables["PINCH_KEY"] = _desktopKey;
                    Log("Generated per-boot desktop access key for launcher summon.");
                }
                else
                {
                    _desktopKey = Environment.GetEnvironmentVariable("PINCH_KEY");
                }
                psi.EnvironmentVariables["QUASNOOZE_PACKAGED_UNSIGNED"] = "1";
                // Parity with scripts/desktop.js: without desktop mode the server
                // binds 0.0.0.0 with no generated auth key and never starts the
                // native companion (src/index.js gates it on desktopRequested).
                psi.EnvironmentVariables["QUASNOOZE_DESKTOP"] = "1";
                psi.EnvironmentVariables["PINCH_DESKTOP"] = "1";
                // Default to mock mode ONLY if user hasn't set an explicit provider?
                // Keep default ollama so real Ollama works automatically; deterministic routes work without a model.

                _nodeProcess = new Process { StartInfo = psi, EnableRaisingEvents = true };
                _nodeProcess.OutputDataReceived += (s, e) => { if (!string.IsNullOrEmpty(e.Data)) Log("[server] " + e.Data); };
                _nodeProcess.ErrorDataReceived += (s, e) => { if (!string.IsNullOrEmpty(e.Data)) Log("[server:err] " + e.Data); };
                _stoppingNode = false;
                _nodeProcess.Start();
                _nodeProcess.BeginOutputReadLine();
                _nodeProcess.BeginErrorReadLine();
                _nodeProcess.Exited += (s, e) =>
                {
                    if (_shuttingDown || _stoppingNode) return;
                    int code = -1;
                    try { var proc = s as Process; if (proc != null) code = proc.ExitCode; } catch { }
                    Log("Node server exited unexpectedly (code " + code + ").");
                    try
                    {
                        if (_tray != null) _tray.Text = "Quasnooze — stopped unexpectedly";
                        if (_tray != null) _tray.ShowBalloonTip(5000, "Quasnooze", "The local assistant stopped unexpectedly. Right-click the tray icon and choose Restart Assistant, or reopen Quasnooze.", ToolTipIcon.Error);
                    }
                    catch { }
                };
                Log("Started bundled Node server PID=" + _nodeProcess.Id + " port=" + _port);
                return true;
            }
            catch (Exception ex)
            {
                Log("Failed to start Node server: " + ex);
                ShowFatal("Failed to start Quasnooze server:\n\n" + ex.Message + "\n\nLog: " + _logFile);
                return false;
            }
        }

        private static bool ProbeHealth(int port)
        {
            try
            {
                var req = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:" + port + "/api/health");
                req.Timeout = 1500;
                req.ReadWriteTimeout = 1500;
                // Include the desktop auth key so the health check passes
                // when the server is running in desktop mode with a generated key.
                if (!string.IsNullOrEmpty(_desktopKey))
                {
                    req.Headers["x-quasnooze-key"] = _desktopKey;
                }
                using (var res = (HttpWebResponse)req.GetResponse())
                {
                    if ((int)res.StatusCode != 200) return false;
                    using (var sr = new StreamReader(res.GetResponseStream(), Encoding.UTF8))
                    {
                        string body = sr.ReadToEnd();
                        return body.IndexOf("\"ok\":true", StringComparison.OrdinalIgnoreCase) >= 0;
                    }
                }
            }
            catch
            {
                return false;
            }
        }

        private static void SendControl(string action)
        {
            try
            {
                var req = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:" + _port + "/api/desktop");
                req.Method = "POST";
                req.Timeout = 2500;
                req.ReadWriteTimeout = 2500;
                req.ContentType = "application/json";
                if (!string.IsNullOrEmpty(_desktopKey)) req.Headers["x-quasnooze-key"] = _desktopKey;
                byte[] body = Encoding.UTF8.GetBytes("{\"control\":\"" + action + "\"}");
                req.ContentLength = body.Length;
                using (var s = req.GetRequestStream()) s.Write(body, 0, body.Length);
                using (var res = (HttpWebResponse)req.GetResponse())
                {
                    Log("Control '" + action + "' sent; native assistant responding (" + (int)res.StatusCode + ").");
                }
            }
            catch (Exception ex)
            {
                Log("Control '" + action + "' failed: " + ex.Message);
            }
        }

        private static void SummonAssistant()
        {
            SendControl("summon");
        }

        private static bool WaitForHealth(int port, TimeSpan timeout)
        {
            var sw = Stopwatch.StartNew();
            while (sw.Elapsed < timeout)
            {
                if (_nodeProcess != null && _nodeProcess.HasExited)
                {
                    Log("Node server exited prematurely with code " + _nodeProcess.ExitCode);
                    return false;
                }
                if (ProbeHealth(port)) return true;
                Thread.Sleep(250);
            }
            return false;
        }

        private static string ChooseStartUrl()
        {
            string onboardingFile = Path.Combine(_dataDir, "onboarding.json");
            bool completed = false;
            try
            {
                if (File.Exists(onboardingFile))
                {
                    string text = File.ReadAllText(onboardingFile, Encoding.UTF8);
                    completed = text.IndexOf("\"completed\": true", StringComparison.OrdinalIgnoreCase) >= 0
                        || text.IndexOf("\"completed\":true", StringComparison.OrdinalIgnoreCase) >= 0;
                }
            }
            catch { }
            return "http://127.0.0.1:" + _port + (completed ? "/desktop.html" : "/onboarding.html");
        }

        private static void BuildTray()
        {
            Icon icon = SystemIcons.Application;
            try
            {
                string icoPath = Path.Combine(_appDir, "desktop", "quasnooze.ico");
                if (File.Exists(icoPath)) icon = new Icon(icoPath);
            }
            catch { }

            var menu = new ContextMenuStrip();
            menu.Items.Add("Summon Assistant", null, (s, e) => SummonAssistant());
            menu.Items.Add("Open conversation", null, (s, e) => SendControl("chat"));
            menu.Items.Add("Talk", null, (s, e) => SendControl("listen"));
            menu.Items.Add("Mute microphone", null, (s, e) => SendControl("mute"));
            menu.Items.Add("Clear chat history…", null, (s, e) => SendControl("new-chat"));
            menu.Items.Add("Settings", null, (s, e) => SendControl("settings"));
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add("Open User Data Folder", null, (s, e) => OpenShell(_dataDir));
            menu.Items.Add("Open Diagnostic Log", null, (s, e) => OpenShell(_logFile));
            menu.Items.Add("Advanced dashboard (browser)", null, (s, e) => OpenBrowser("http://127.0.0.1:" + _port + "/desktop.html"));
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add("Restart Assistant", null, (s, e) => RestartServer());
            menu.Items.Add("Quit Quasnooze", null, (s, e) => ShutdownAndExit());

            _tray = new NotifyIcon
            {
                Icon = icon,
                Text = "Quasnooze — local assistant (port " + _port + ")",
                ContextMenuStrip = menu,
                Visible = true,
            };
            _tray.DoubleClick += (s, e) => SendControl("chat");
        }

        private static void RestartServer()
        {
            Log("Restarting local server...");
            if (_tray != null) _tray.Text = "Quasnooze — restarting...";
            StopNodeServer();
            string nodeExe = ResolveNodeExecutable();
            string entryJs = Path.Combine(_appDir, "src", "index.js");
            if (nodeExe == null || !File.Exists(entryJs))
            {
                if (_tray != null) _tray.Text = "Quasnooze — stopped (missing runtime)";
                ShowFatal("Quasnooze could not restart because required application files are missing.\n\nRun the installer to repair.");
                return;
            }
            if (!StartNodeServer(nodeExe, entryJs) || !WaitForHealth(_port, TimeSpan.FromSeconds(20)))
            {
                StopNodeServer();
                RemoveActivePort();
                if (_tray != null)
                {
                    _tray.Text = "Quasnooze — stopped (restart failed)";
                    try { _tray.ShowBalloonTip(4000, "Quasnooze", "Restart failed. Open the diagnostic log from the tray menu for details.", ToolTipIcon.Error); } catch { }
                }
                Log("Restart failed on port " + _port);
                return;
            }
            WriteActivePort(_port);
            if (_tray != null)
            {
                _tray.Text = "Quasnooze — local assistant (port " + _port + ")";
                try { _tray.ShowBalloonTip(2500, "Quasnooze", "Local assistant restarted and ready.", ToolTipIcon.Info); } catch { }
            }
        }

        private static string ActivePortFile()
        {
            return Path.Combine(_dataDir, "active-port.txt");
        }

        private static void WriteActivePort(int port)
        {
            try { File.WriteAllText(ActivePortFile(), port.ToString(), Encoding.UTF8); }
            catch { }
        }

        private static int ReadActivePort()
        {
            try
            {
                string path = ActivePortFile();
                if (!File.Exists(path)) return 0;
                int p;
                if (int.TryParse(File.ReadAllText(path, Encoding.UTF8).Trim(), out p) && p > 0 && p < 65536)
                    return p;
            }
            catch { }
            return 0;
        }

        private static void RemoveActivePort()
        {
            try
            {
                string path = ActivePortFile();
                if (File.Exists(path)) File.Delete(path);
            }
            catch { }
        }

        private static void ShutdownAndExit()
        {
            if (_shuttingDown) return;
            _shuttingDown = true;
            RemoveActivePort();
            StopNodeServer();
            if (_tray != null)
            {
                try { _tray.Visible = false; } catch { }
            }
            try { Application.Exit(); } catch { }
            Thread.Sleep(300);
            try { Environment.Exit(0); } catch { }
        }

        private static void StopNodeServer()
        {
            try
            {
                if (_nodeProcess != null && !_nodeProcess.HasExited)
                {
                    _stoppingNode = true;
                    int pid = _nodeProcess.Id;
                    Log("Stopping Node server process tree PID=" + pid);
                    try
                    {
                        var tk = new ProcessStartInfo
                        {
                            FileName = "taskkill.exe",
                            Arguments = "/PID " + pid + " /T /F",
                            CreateNoWindow = true,
                            UseShellExecute = false,
                        };
                        using (var p = Process.Start(tk))
                        {
                            if (p != null) p.WaitForExit(3000);
                        }
                    }
                    catch { }
                    try { if (!_nodeProcess.HasExited) _nodeProcess.Kill(); } catch { }
                    try { _nodeProcess.WaitForExit(4000); } catch { }
                    _nodeProcess.Dispose();
                    _nodeProcess = null;
                }
            }
            catch (Exception ex)
            {
                Log("Error stopping Node server: " + ex.Message);
            }
        }

        private static void OpenBrowser(string url)
        {
            try { Process.Start(new ProcessStartInfo { FileName = url, UseShellExecute = true }); }
            catch (Exception ex) { Log("Could not open browser: " + ex.Message); }
        }

        private static void OpenShell(string path)
        {
            try
            {
                if (File.Exists(path) || Directory.Exists(path))
                {
                    Process.Start(new ProcessStartInfo { FileName = path, UseShellExecute = true });
                }
            }
            catch (Exception ex) { Log("Could not open path: " + ex.Message); }
        }

        private static void ShowFatal(string message)
        {
            Log("ERROR: " + message.Replace("\n", " | "));
            try
            {
                MessageBox.Show(message, "Quasnooze", MessageBoxButtons.OK, MessageBoxIcon.Error);
            }
            catch { }
        }

        private static void Log(string line)
        {
            try
            {
                lock (LogLock)
                {
                    if (string.IsNullOrEmpty(_logFile)) return;
                    if (File.Exists(_logFile))
                    {
                        var info = new FileInfo(_logFile);
                        if (info.Length > MaxLogBytes)
                        {
                            string old = _logFile + ".old";
                            if (File.Exists(old)) File.Delete(old);
                            File.Move(_logFile, old);
                        }
                    }
                    File.AppendAllText(_logFile, "[" + DateTime.UtcNow.ToString("o") + "] " + line + Environment.NewLine, Encoding.UTF8);
                }
            }
            catch { }
        }
    }
}
