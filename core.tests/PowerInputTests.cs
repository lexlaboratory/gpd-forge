// GPD Forge — power input without hardware. GPL-3.0-or-later.
using GpdForge.Power;
using Xunit;

namespace GpdForge.Core.Tests;

public class PowerInputTests
{
    [Fact]
    public void Power_delivery_is_not_inferred_from_the_presence_of_an_accessory()
    {
        var now = DateTimeOffset.UtcNow;
        var input = PowerInput.From(true, 15500, 32000, ["USB-C Dock"], now);
        Assert.True(input.DockHint);
        Assert.True(input.TypeCHint);
        Assert.Equal(15.5, input.ChargeW);
        Assert.Equal(32, input.RemainingWh);
        var missing = PowerInput.From(null, 5000, uint.MaxValue, null, now);
        Assert.Null(missing.ChargeW);
        Assert.Null(missing.RemainingWh);
        Assert.Null(missing.DockHint);
        var unknown = PowerInput.From(true, uint.MaxValue, 0, ["mouse"], now);
        Assert.Null(unknown.ChargeW);
        Assert.False(unknown.DockHint);
        Assert.False(unknown.TypeCHint);
    }

    [Fact]
    public async Task Multiple_requests_share_one_WMI_probe()
    {
        int reads = 0;
        var monitor = new PowerInputMonitor(() => { Interlocked.Increment(ref reads); return PowerInput.Unknown; });
        await Task.WhenAll(Enumerable.Range(0, 10).Select(_ => monitor.ReadAsync(default)));
        Assert.Equal(1, reads);
    }
}
