using System;
using System.Collections.Generic;
using System.Globalization;
using System.Runtime.InteropServices;
using System.Threading;

internal static class PtyGuard
{
    private const uint SetQuotaAndTerminate = 0x1101;
    private const uint QueryLimited = 0x1000;
    private const uint Synchronize = 0x100000;
    private const uint KillOnClose = 0x2000;
    private const int ExtendedLimitInformation = 9;

    [StructLayout(LayoutKind.Sequential)]
    private struct ProcessInformation
    {
        public IntPtr Reserved1, Peb, Reserved2, Reserved3, Pid, Parent;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct BasicLimitInformation
    {
        public long ProcessTime, JobTime;
        public uint Flags;
        public UIntPtr MinWorkingSet, MaxWorkingSet;
        public uint ActiveProcesses;
        public UIntPtr Affinity;
        public uint PriorityClass, SchedulingClass;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct IoCounters
    {
        public ulong ReadOperations, WriteOperations, OtherOperations, ReadBytes, WriteBytes, OtherBytes;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct ExtendedLimits
    {
        public BasicLimitInformation Basic;
        public IoCounters Io;
        public UIntPtr ProcessMemory, JobMemory, PeakProcessMemory, PeakJobMemory;
    }

    [DllImport("kernel32.dll")]
    private static extern IntPtr GetCurrentProcess();

    [DllImport("ntdll.dll")]
    private static extern int NtQueryInformationProcess(IntPtr process, int infoClass,
        out ProcessInformation info, int length, out int returnedLength);

    [DllImport("kernel32.dll")]
    private static extern IntPtr OpenProcess(uint rights, bool inherit, int pid);

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
    private static extern IntPtr CreateJobObject(IntPtr attributes, string name);

    [DllImport("kernel32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool SetInformationJobObject(IntPtr job, int infoClass, ref ExtendedLimits limits, int length);

    [DllImport("kernel32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);

    [DllImport("kernel32.dll")]
    private static extern bool CloseHandle(IntPtr handle);

    [DllImport("kernel32.dll")]
    private static extern uint WaitForSingleObject(IntPtr handle, uint timeout);

    private static bool IsChildOf(IntPtr process, int pid)
    {
        ProcessInformation info;
        int length;
        return NtQueryInformationProcess(process, 0, out info, Marshal.SizeOf(typeof(ProcessInformation)), out length) == 0
            && info.Parent.ToInt64() == pid;
    }

    private static IntPtr Attach(int pid, int parent)
    {
        // Hold the process handle throughout the ancestry check and assignment to avoid PID reuse.
        IntPtr process = OpenProcess(SetQuotaAndTerminate, false, pid);
        if (process == IntPtr.Zero) return IntPtr.Zero;
        try
        {
            if (!IsChildOf(process, parent)) return IntPtr.Zero;
            IntPtr job = CreateJobObject(IntPtr.Zero, null);
            if (job == IntPtr.Zero) return IntPtr.Zero;
            var limits = new ExtendedLimits();
            limits.Basic.Flags = KillOnClose;
            if (SetInformationJobObject(job, ExtendedLimitInformation, ref limits, Marshal.SizeOf(typeof(ExtendedLimits)))
                && AssignProcessToJobObject(job, process)) return job;
            CloseHandle(job);
            return IntPtr.Zero;
        }
        finally { CloseHandle(process); }
    }

    private static int Main(string[] args)
    {
        int parentPid;
        if (args.Length != 1 || !Int32.TryParse(args[0], NumberStyles.None, CultureInfo.InvariantCulture, out parentPid)
            || !IsChildOf(GetCurrentProcess(), parentPid)) return 1;
        IntPtr parent = OpenProcess(Synchronize | QueryLimited, false, parentPid);
        if (parent == IntPtr.Zero) return 1;
        // The parent handle also covers a crash that leaves another process holding a copy of stdin.
        var watcher = new Thread(delegate() {
            WaitForSingleObject(parent, UInt32.MaxValue);
            Environment.Exit(0);
        });
        watcher.IsBackground = true;
        watcher.Start();
        var jobs = new Dictionary<int, IntPtr>();
        try
        {
            string line;
            while ((line = Console.ReadLine()) != null)
            {
                int pid;
                if (line.Length < 3 || !Int32.TryParse(line.Substring(2), NumberStyles.None, CultureInfo.InvariantCulture, out pid))
                    continue;
                IntPtr job;
                if (line[0] == '-')
                {
                    if (jobs.TryGetValue(pid, out job))
                    {
                        jobs.Remove(pid);
                        CloseHandle(job);
                    }
                }
                else if (line[0] == '+')
                {
                    job = jobs.ContainsKey(pid) ? IntPtr.Zero : Attach(pid, parentPid);
                    if (job != IntPtr.Zero) jobs.Add(pid, job);
                    Console.WriteLine(pid.ToString(CultureInfo.InvariantCulture) + (job == IntPtr.Zero ? " failed" : " ok"));
                }
            }
        }
        finally
        {
            foreach (IntPtr job in jobs.Values) CloseHandle(job);
        }
        return 0;
    }
}
