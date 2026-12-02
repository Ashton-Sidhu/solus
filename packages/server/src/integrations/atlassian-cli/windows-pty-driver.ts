/**
 * The PowerShell script that runs one program in a Windows pseudo-console
 * (ConPTY) with plain pipes on the outside (docs/plans/atlassian-cli-server.md
 * §14). Windows has no `script(1)`, and `twg login` needs a terminal; this
 * needs no native module. It was tested with `twg` 1.4.8 on Windows 11 and
 * Windows PowerShell 5.1.
 *
 *   stdout : the bytes the pseudo-console writes (UTF-8 text with control sequences)
 *   stdin  : bytes become keys. The end of stdin ends the program.
 *   stderr : "TWGPTY pid=<n>" after the start, "TWGPTY exit=<code>" at the end, "TWGPTY error=…" on a failure
 *   exit   : the program's exit code (250: the script itself failed)
 *
 * The text is in the code, not in a file of the build, so the host writes it
 * to its data directory when it needs it.
 */
export const WINDOWS_PTY_DRIVER = String.raw`[CmdletBinding(PositionalBinding = $false)]
param(
  [Parameter(Mandatory = $true)][string]$Exe,
  [int]$Cols = 200,
  [int]$Rows = 50,
  [string]$ArgsB64 = '',
  [Parameter(ValueFromRemainingArguments = $true)][string[]]$ChildArgs
)
$ErrorActionPreference = 'Stop'

$source = @'
using System;
using System.IO;
using System.Text;
using System.Threading;
using System.Runtime.InteropServices;
using Microsoft.Win32.SafeHandles;

public static class TwgPty
{
    [StructLayout(LayoutKind.Sequential)]
    struct COORD { public short X; public short Y; }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct STARTUPINFO
    {
        public int cb; public string lpReserved; public string lpDesktop; public string lpTitle;
        public int dwX; public int dwY; public int dwXSize; public int dwYSize;
        public int dwXCountChars; public int dwYCountChars; public int dwFillAttribute; public int dwFlags;
        public short wShowWindow; public short cbReserved2; public IntPtr lpReserved2;
        public IntPtr hStdInput; public IntPtr hStdOutput; public IntPtr hStdError;
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct STARTUPINFOEX { public STARTUPINFO StartupInfo; public IntPtr lpAttributeList; }

    [StructLayout(LayoutKind.Sequential)]
    struct PROCESS_INFORMATION { public IntPtr hProcess; public IntPtr hThread; public int dwProcessId; public int dwThreadId; }

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool CreatePipe(out IntPtr hReadPipe, out IntPtr hWritePipe, IntPtr lpPipeAttributes, int nSize);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern int CreatePseudoConsole(COORD size, IntPtr hInput, IntPtr hOutput, uint dwFlags, out IntPtr phPC);
    [DllImport("kernel32.dll")]
    static extern void ClosePseudoConsole(IntPtr hPC);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool InitializeProcThreadAttributeList(IntPtr lpAttributeList, int dwAttributeCount, int dwFlags, ref IntPtr lpSize);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool UpdateProcThreadAttribute(IntPtr lpAttributeList, uint dwFlags, IntPtr attribute, IntPtr lpValue, IntPtr cbSize, IntPtr lpPreviousValue, IntPtr lpReturnSize);
    [DllImport("kernel32.dll")]
    static extern void DeleteProcThreadAttributeList(IntPtr lpAttributeList);
    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    static extern bool CreateProcessW(string lpApplicationName, StringBuilder lpCommandLine, IntPtr lpProcessAttributes, IntPtr lpThreadAttributes,
        bool bInheritHandles, uint dwCreationFlags, IntPtr lpEnvironment, string lpCurrentDirectory, ref STARTUPINFOEX lpStartupInfo, out PROCESS_INFORMATION lpProcessInformation);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern uint WaitForSingleObject(IntPtr hHandle, uint dwMilliseconds);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool GetExitCodeProcess(IntPtr hProcess, out uint lpExitCode);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool TerminateProcess(IntPtr hProcess, uint uExitCode);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool CloseHandle(IntPtr hObject);

    const uint EXTENDED_STARTUPINFO_PRESENT = 0x00080000;
    const int STARTF_USESTDHANDLES = 0x00000100;
    static readonly IntPtr PROC_THREAD_ATTRIBUTE_PSEUDOCONSOLE = (IntPtr)0x00020016;

    // Quote one argument the way CommandLineToArgvW / the C runtime reads it back.
    public static string Quote(string a)
    {
        if (a.Length > 0 && a.IndexOfAny(new char[] { ' ', '\t', '\n', '\v', '"' }) < 0) return a;
        StringBuilder sb = new StringBuilder("\"");
        for (int i = 0; ; i++)
        {
            int bs = 0;
            while (i < a.Length && a[i] == '\\') { i++; bs++; }
            if (i == a.Length) { sb.Append('\\', bs * 2); break; }
            if (a[i] == '"') { sb.Append('\\', bs * 2 + 1); sb.Append('"'); }
            else { sb.Append('\\', bs); sb.Append(a[i]); }
        }
        sb.Append('"');
        return sb.ToString();
    }

    static void Fail(string what)
    {
        throw new InvalidOperationException(what + " failed, Win32 error " + Marshal.GetLastWin32Error());
    }

    public static int Run(string exe, string[] args, short cols, short rows)
    {
        IntPtr inRead, inWrite, outRead, outWrite;
        if (!CreatePipe(out inRead, out inWrite, IntPtr.Zero, 0)) Fail("CreatePipe(in)");
        if (!CreatePipe(out outRead, out outWrite, IntPtr.Zero, 0)) Fail("CreatePipe(out)");

        COORD size; size.X = cols; size.Y = rows;
        IntPtr hPC;
        int hr = CreatePseudoConsole(size, inRead, outWrite, 0, out hPC);
        if (hr != 0) throw new InvalidOperationException("CreatePseudoConsole failed, HRESULT 0x" + hr.ToString("X8"));
        // The pseudo-console holds its own copies of these two ends.
        CloseHandle(inRead);
        CloseHandle(outWrite);

        IntPtr attrSize = IntPtr.Zero;
        InitializeProcThreadAttributeList(IntPtr.Zero, 1, 0, ref attrSize);
        IntPtr attrList = Marshal.AllocHGlobal(attrSize);
        if (!InitializeProcThreadAttributeList(attrList, 1, 0, ref attrSize)) Fail("InitializeProcThreadAttributeList");
        if (!UpdateProcThreadAttribute(attrList, 0, PROC_THREAD_ATTRIBUTE_PSEUDOCONSOLE, hPC, (IntPtr)IntPtr.Size, IntPtr.Zero, IntPtr.Zero)) Fail("UpdateProcThreadAttribute");

        STARTUPINFOEX si = new STARTUPINFOEX();
        si.StartupInfo.cb = Marshal.SizeOf(typeof(STARTUPINFOEX));
        // This script's own stdin, stdout and stderr are pipes. Without this flag (and null handles) the
        // program would get those pipes and not the pseudo-console.
        si.StartupInfo.dwFlags = STARTF_USESTDHANDLES;
        si.lpAttributeList = attrList;

        StringBuilder cmd = new StringBuilder(Quote(exe));
        if (args != null) foreach (string a in args) { cmd.Append(' '); cmd.Append(Quote(a)); }

        PROCESS_INFORMATION pi;
        if (!CreateProcessW(null, cmd, IntPtr.Zero, IntPtr.Zero, false, EXTENDED_STARTUPINFO_PRESENT, IntPtr.Zero, null, ref si, out pi)) Fail("CreateProcessW");
        CloseHandle(pi.hThread);
        DeleteProcThreadAttributeList(attrList);
        Marshal.FreeHGlobal(attrList);

        Stream stderr = Console.OpenStandardError();
        byte[] note = Encoding.ASCII.GetBytes("TWGPTY pid=" + pi.dwProcessId + "\n");
        stderr.Write(note, 0, note.Length); stderr.Flush();

        IntPtr hProcess = pi.hProcess;
        FileStream ptyOut = new FileStream(new SafeFileHandle(outRead, true), FileAccess.Read, 1, false);
        FileStream ptyIn = new FileStream(new SafeFileHandle(inWrite, true), FileAccess.Write, 1, false);

        Thread outPump = new Thread(delegate ()
        {
            Stream stdout = Console.OpenStandardOutput();
            byte[] buf = new byte[8192];
            try
            {
                while (true)
                {
                    int n = ptyOut.Read(buf, 0, buf.Length);
                    if (n <= 0) break;
                    stdout.Write(buf, 0, n);
                    stdout.Flush();
                }
            }
            catch (IOException) { }
        });
        outPump.IsBackground = true;
        outPump.Start();

        Thread inPump = new Thread(delegate ()
        {
            Stream stdin = Console.OpenStandardInput();
            byte[] buf = new byte[256];
            try
            {
                while (true)
                {
                    int n = stdin.Read(buf, 0, buf.Length);
                    if (n <= 0) break;
                    ptyIn.Write(buf, 0, n);
                    ptyIn.Flush();
                }
            }
            catch (IOException) { }
            // The end of stdin: the host is gone or wants to stop. End the program.
            TerminateProcess(hProcess, 1);
        });
        inPump.IsBackground = true;
        inPump.Start();

        WaitForSingleObject(hProcess, 0xFFFFFFFF);
        uint code;
        GetExitCodeProcess(hProcess, out code);
        ClosePseudoConsole(hPC);     // makes the pseudo-console flush and close its end of the output pipe
        outPump.Join(5000);
        CloseHandle(hProcess);

        note = Encoding.ASCII.GetBytes("TWGPTY exit=" + code + "\n");
        stderr.Write(note, 0, note.Length); stderr.Flush();
        return unchecked((int)code);
    }
}
'@

try {
  Add-Type -TypeDefinition $source -Language CSharp
  $list = @()
  if ($ArgsB64) { $list += @(ConvertFrom-Json ([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($ArgsB64)))) }
  if ($ChildArgs) { $list += $ChildArgs }
  $code = [TwgPty]::Run($Exe, [string[]]$list, [int16]$Cols, [int16]$Rows)
  exit $code
} catch {
  [Console]::Error.WriteLine('TWGPTY error=' + $_.Exception.Message)
  exit 250
}
`
