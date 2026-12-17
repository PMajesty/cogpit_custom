using System;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Diagnostics;
using System.Security.Cryptography;
using System.Windows.Forms;
using System.Drawing;
using System.Threading;

[assembly: AssemblyTitle("Cogpit QCode")]
[assembly: AssemblyDescription("Cogpit QCode для Windows")]
[assembly: AssemblyProduct("Cogpit QCode")]
[assembly: AssemblyVersion("3.8.2.0")]

static class Launcher {
    const string Name = "Cogpit QCode";
    const string Binary = Name + ".exe";
    [STAThread]
    static void Main() {
        Application.EnableVisualStyles();
        try {
            string root = Path.Combine(Environment.GetEnvironmentVariable("LOCALAPPDATA") ?? Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "CogpitQCode", "app");
            string folder = Path.Combine(root, Payload.Hash.Substring(0, 16));
            string exe = Path.Combine(folder, Binary);
            using (var mutex = new Mutex(false, @"Local\CogpitQCode-" + Payload.Hash)) {
                try { mutex.WaitOne(); } catch (AbandonedMutexException) {}
                try {
                    if (!File.Exists(exe) || !File.Exists(Path.Combine(folder, "resources", "app.asar"))) {
                        Directory.CreateDirectory(root);
                        Extract(folder);
                    }
                } finally { mutex.ReleaseMutex(); }
            }
            Process.Start(new ProcessStartInfo(exe) { WorkingDirectory = folder, UseShellExecute = false });
        } catch (Exception e) {
            MessageBox.Show("Не удалось запустить Cogpit. Проверьте, что на диске есть 2 ГБ свободного места и разрешён запуск приложения.\n\n" + e.Message, Name, MessageBoxButtons.OK, MessageBoxIcon.Error);
        }
    }

    static void Extract(string folder) {
        string temp = folder + "." + Guid.NewGuid().ToString("N").Substring(0, 8);
        using (var win = new Form { Text = Name, ControlBox = false, StartPosition = FormStartPosition.CenterScreen, FormBorderStyle = FormBorderStyle.FixedDialog, ClientSize = new Size(430, 118), BackColor = Color.FromArgb(22,25,29), ForeColor = Color.White, Font = new Font("Segoe UI", 11) })
        using (var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("app.zip"))
        using (var sha = SHA256.Create()) {
            var progress = new ProgressBar { Left = 25, Top = 78, Width = 380, Height = 10, Maximum = 100 };
            var label = new Label { Left = 24, Top = 24, Width = 385, Height = 46, Text = "Проверяем файлы приложения…" };
            win.Controls.Add(label);
            win.Controls.Add(progress);
            win.Show();
            Application.DoEvents();
            if (BitConverter.ToString(sha.ComputeHash(stream)).Replace("-", "") != Payload.Hash)
                throw new InvalidDataException("Файл повреждён. Получите новую копию приложения.");
            stream.Position = 0;
            label.Text = "Готовим Cogpit к первому запуску.\nВ следующий раз он откроется быстрее.";
            using (var zip = new ZipArchive(stream, ZipArchiveMode.Read)) {
                Directory.CreateDirectory(temp);
                try {
                    long bytes = 0;
                    var buffer = new byte[262144];
                    foreach (var item in zip.Entries) {
                        var dest = Path.GetFullPath(Path.Combine(temp,item.FullName));
                        if (!dest.StartsWith(temp + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase)) throw new InvalidDataException();
                        if (item.Name.Length == 0) { Directory.CreateDirectory(dest); continue; }
                        Directory.CreateDirectory(Path.GetDirectoryName(dest));
                        using (var src = item.Open())
                        using (var output = new FileStream(dest,FileMode.CreateNew,FileAccess.Write,FileShare.None)) {
                            int n;
                            while ((n = src.Read(buffer,0,buffer.Length)) > 0) {
                                output.Write(buffer,0,n);
                                bytes += n;
                                int percent = (int)(bytes * 100 / Payload.Bytes);
                                if (percent != progress.Value) { progress.Value = percent; Application.DoEvents(); }
                            }
                            if (output.Length != item.Length) throw new InvalidDataException();
                        }
                    }
                    if (Directory.Exists(folder)) Directory.Move(folder,temp+".incomplete");
                    Directory.Move(temp, folder);
                } finally {
                    if (Directory.Exists(temp)) Directory.Delete(temp,true);
                }
            }
        }
    }
}
