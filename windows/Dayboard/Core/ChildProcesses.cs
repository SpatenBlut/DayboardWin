using System.Diagnostics;
using System.Net.Sockets;
using System.Runtime.InteropServices;

namespace Dayboard.Core;

/// <summary>Gemeinsames für Kindprozesse der lokalen KI (llama-server, strata-CLI): freier Port, Job-Objekte.</summary>
internal static class ChildProcesses
{
    public static int FreePort()
    {
        var listener = new TcpListener(System.Net.IPAddress.Loopback, 0);
        listener.Start();
        var port = ((System.Net.IPEndPoint)listener.LocalEndpoint).Port;
        listener.Stop();
        return port;
    }

    /// <summary>Job-Objekt mit „beim Schliessen alle beenden“ – der HUB hält den einzigen Griff.</summary>
    public static class KillWithHub
    {
        private const int ExtendedLimitInformation = 9;
        private const uint KillOnJobClose = 0x2000;
        private const uint BreakawayOk = 0x800;

        [StructLayout(LayoutKind.Sequential)]
        private struct BasicLimits
        {
            public long PerProcessUserTimeLimit, PerJobUserTimeLimit;
            public uint LimitFlags;
            public UIntPtr MinimumWorkingSetSize, MaximumWorkingSetSize;
            public uint ActiveProcessLimit;
            public UIntPtr Affinity;
            public uint PriorityClass, SchedulingClass;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct ExtendedLimits
        {
            public BasicLimits Basic;
            public ulong ReadOperationCount, WriteOperationCount, OtherOperationCount, ReadTransferCount, WriteTransferCount, OtherTransferCount;
            public UIntPtr ProcessMemoryLimit, JobMemoryLimit, PeakProcessMemoryUsed, PeakJobMemoryUsed;
        }

        [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] private static extern IntPtr CreateJobObject(IntPtr attributes, string? name);
        [DllImport("kernel32.dll")] private static extern bool SetInformationJobObject(IntPtr job, int infoClass, ref ExtendedLimits info, int length);
        [DllImport("kernel32.dll")] private static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);

        private static readonly IntPtr Job = Create(KillOnJobClose);
        // Für Strata: ein Prozess darf sich lösen (Daemon mit CREATE_BREAKAWAY_FROM_JOB), alles andere endet mit dem HUB.
        private static readonly IntPtr LooseJob = Create(KillOnJobClose | BreakawayOk);

        private static IntPtr Create(uint flags)
        {
            var job = CreateJobObject(IntPtr.Zero, null);
            var limits = new ExtendedLimits { Basic = { LimitFlags = flags } };
            if (job != IntPtr.Zero) SetInformationJobObject(job, ExtendedLimitInformation, ref limits, Marshal.SizeOf<ExtendedLimits>());
            return job;
        }

        public static void Add(Process process)
        {
            if (Job == IntPtr.Zero || !AssignProcessToJobObject(Job, process.Handle))
                Log.Line("ki: Job-Objekt nicht verfügbar – Kindprozess endet nur mit dem normalen Beenden");
        }

        /// <summary>Wie <see cref="Add"/>, aber der Prozess darf sich mit CREATE_BREAKAWAY_FROM_JOB lösen.</summary>
        public static void AddBreakawayAllowed(Process process)
        {
            if (LooseJob == IntPtr.Zero || !AssignProcessToJobObject(LooseJob, process.Handle))
                Log.Line("strata: Job-Objekt nicht verfügbar – Strata endet nur mit dem normalen Beenden");
        }
    }
}
