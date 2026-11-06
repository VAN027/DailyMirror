$ErrorActionPreference = 'Stop'
# One job owns only our children. Closing its handle also covers a crashed host.
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class ActivityJob {
 [DllImport("kernel32.dll", CharSet=CharSet.Unicode)] public static extern IntPtr CreateJobObject(IntPtr security, string name);
 [DllImport("kernel32.dll")] public static extern bool SetInformationJobObject(IntPtr job, int type, IntPtr info, uint size);
 [DllImport("kernel32.dll")] public static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
 [DllImport("kernel32.dll")] public static extern bool CloseHandle(IntPtr handle);
 [StructLayout(LayoutKind.Sequential)] public struct Basic { public long PerProcess, PerJob; public uint Flags; public UIntPtr Min, Max; public uint Count; public UIntPtr Affinity; public uint Priority, Scheduling; }
 [StructLayout(LayoutKind.Sequential)] public struct Counters { public ulong ReadOps, WriteOps, OtherOps, ReadBytes, WriteBytes, OtherBytes; }
 [StructLayout(LayoutKind.Sequential)] public struct Limits { public Basic Basic; public Counters IO; public UIntPtr ProcessMemory, JobMemory, PeakProcess, PeakJob; }
 public static IntPtr Create() {
  var job = CreateJobObject(IntPtr.Zero, null);
  var value = new Limits(); value.Basic.Flags = 0x2000;
  int size = Marshal.SizeOf(value); var pointer = Marshal.AllocHGlobal(size);
  try { Marshal.StructureToPtr(value, pointer, false); if(job == IntPtr.Zero || !SetInformationJobObject(job, 9, pointer, (uint)size)) throw new Exception("JOB_FAILED"); }
  finally { Marshal.FreeHGlobal(pointer); }
  return job;
 }
 public static void Drain(System.IO.StreamReader reader) {
  System.Threading.Tasks.Task.Run(() => { try { while(reader.ReadLine() != null) {} } catch(System.IO.IOException) {} catch(ObjectDisposedException) {} });
 }
 public static System.Threading.Tasks.Task<string> ReadControl() { return System.Threading.Tasks.Task.Run(() => Console.ReadLine()); }
}
'@
$job = [IntPtr]::Zero
$children = @()
try {
  $configuration = [Console]::ReadLine() | ConvertFrom-Json
  $job = [ActivityJob]::Create()
  foreach ($component in $configuration.components) {
    $info = New-Object System.Diagnostics.ProcessStartInfo
    $info.FileName = $component.exe
    foreach ($argument in $component.args) { if ($argument -notmatch '^[a-zA-Z0-9_.:-]+$') { throw 'INVALID_ARGUMENT' } }
    $info.Arguments = ($component.args -join ' ')
    $info.UseShellExecute = $false
    $info.CreateNoWindow = $true
    $info.RedirectStandardInput = $true
    $info.RedirectStandardOutput = $true
    $info.RedirectStandardError = $true
    $process = [System.Diagnostics.Process]::Start($info)
    $process.StandardInput.Close()
    if (![ActivityJob]::AssignProcessToJobObject($job, $process.Handle)) { $process.Kill(); throw 'JOB_ASSIGN_FAILED' }
    # Drain privately; upstream messages can contain application metadata.
    [ActivityJob]::Drain($process.StandardOutput)
    [ActivityJob]::Drain($process.StandardError)
    $children += $process
  }
  @{state='started';pids=@($children | ForEach-Object { $_.Id })} | ConvertTo-Json -Compress | Write-Output
  $inputTask = [ActivityJob]::ReadControl()
  while (!$inputTask.Wait(250)) {
    foreach ($child in $children) { if ($child.HasExited) { throw 'COMPONENT_EXITED' } }
  }
} catch { Write-Output '{"state":"error"}' }
finally {
  if ($job -ne [IntPtr]::Zero) { $null = [ActivityJob]::CloseHandle($job) }
  foreach ($child in $children) { try { $null = $child.WaitForExit(5000) } catch {}; $child.Dispose() }
}
