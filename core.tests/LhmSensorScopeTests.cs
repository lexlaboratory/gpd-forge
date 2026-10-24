// GPD Forge — what the daemon asks LibreHardwareMonitor to open. GPL-3.0-or-later.
//
// 2026-10-21 08:23 on the device: the service died with an AccessViolationException inside
// LibreHardwareMonitor.Hardware.Gpu.AmdGpu.Update(), called from the telemetry sampler. A native access
// violation cannot be caught in .NET, so the only protection is not to make the call: the daemon reads
// CPU package power, CPU temperature, clocks and the fan through LHM, and the GPU not at all.
using GpdForge.Telemetry;
using Xunit;

namespace GpdForge.Core.Tests;

public class LhmSensorScopeTests
{
    [Fact]
    public void The_daemon_never_opens_LibreHardwareMonitors_GPU_code()
    {
        var computer = LhmHardwareSensors.NewComputer();

        Assert.False(computer.IsGpuEnabled);
        Assert.True(computer.IsCpuEnabled);
    }
}
