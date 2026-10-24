// GPD Forge — an alert store that cannot save must not take the daemon down. GPL-3.0-or-later.
//
// 2026-10-21..23 on the device: the service died at every start with
// "UnauthorizedAccessException: Access to the path is denied" from File.Replace in AlertStore.Persist,
// raised by the guardian's first alert of the tick. A failed save of the alert history killed TDP and fan
// control with it, and the fan sat at whatever the firmware chose for two days.
using GpdForge.Alerts;
using Xunit;

namespace GpdForge.Core.Tests;

public sealed class AlertStorePersistenceTests
{
    [Fact]
    public void A_store_that_cannot_save_keeps_the_alert_and_does_not_throw()
    {
        using var temp = new AlertTempDir();
        var store = new AlertStore(temp.Path, new AlertFakeClock(DateTimeOffset.UtcNow));
        store.Publish(AlertCategory.System, AlertSeverity.Info, "first", "saved normally");
        var file = Path.Combine(temp.Path, "alerts.json");
        // File.Replace onto a read-only file fails with exactly the exception the device logged.
        File.SetAttributes(file, FileAttributes.ReadOnly);
        try
        {
            var second = store.Publish(AlertCategory.Thermal, AlertSeverity.Aviso, "Thermal guardian",
                "CPU temperature is unreadable", null, "guardian:temperature-unreadable");

            Assert.Contains(store.List(), e => e.Id == second.Id);
        }
        finally { File.SetAttributes(file, FileAttributes.Normal); }
    }

    [Fact]
    public void Saving_resumes_once_the_file_can_be_written_again()
    {
        using var temp = new AlertTempDir();
        var store = new AlertStore(temp.Path, new AlertFakeClock(DateTimeOffset.UtcNow));
        store.Publish(AlertCategory.System, AlertSeverity.Info, "first", "saved normally");
        var file = Path.Combine(temp.Path, "alerts.json");
        File.SetAttributes(file, FileAttributes.ReadOnly);
        store.Publish(AlertCategory.System, AlertSeverity.Info, "second", "kept in memory");
        File.SetAttributes(file, FileAttributes.Normal);

        store.Publish(AlertCategory.System, AlertSeverity.Info, "third", "saved again");

        var reloaded = new AlertStore(temp.Path, new AlertFakeClock(DateTimeOffset.UtcNow));
        Assert.Equal(3, reloaded.List().Count);
    }
}
