// GPL-3.0-or-later
using System.Diagnostics;
using System.Text.Json;
using LibreHardwareMonitor.Hardware;

namespace GpdForge.Telemetry;

// A native access violation cannot be caught by the service. CPU and GPU never share a host,
// and an optional GPU read is never awaited by the guardian. One request in flight per host.
internal static class SensorHost
{
    internal static bool Permitted(bool gpu, string? hardware, string? temperature) =>
        hardware == "1" && (!gpu || temperature == "1");

    internal static bool Enabled(bool gpu) => Permitted(gpu,
        Environment.GetEnvironmentVariable("GPDFORGE_ENABLE_HARDWARE"),
        Environment.GetEnvironmentVariable("GPDFORGE_ENABLE_GPU_TEMPERATURE"));

    public static void Run(bool gpu)
    {
        if (!Enabled(gpu)) return;
        using var sensors = gpu ? null : new LhmHardwareSensors();
        Computer? graphics = gpu ? new Computer { IsGpuEnabled = true } : null;
        try
        {
            graphics?.Open();
            Serve(Console.In, Console.Out, () =>
            {
                if (graphics is null) return sensors!.TryRead(out var sample) ? sample : default;
                foreach (var adapter in graphics.Hardware)
                {
                    adapter.Update();
                    foreach (var s in adapter.Sensors)
                        if (s.SensorType == SensorType.Temperature && s.Value is > 0 and <= 150)
                            return new HwSample(0, 0, Math.Round(s.Value.Value, 1), 0);
                }
                return default;
            });
        }
        finally { graphics?.Close(); }
    }

    internal static void Serve(TextReader input, TextWriter output, Func<HwSample> read)
    {
        while (input.ReadLine() == "sample")
        {
            output.WriteLine(JsonSerializer.Serialize(read()));
            output.Flush();
        }
    }

    internal static ProcessStartInfo StartInfo(string executable, bool gpu)
    {
        var info = new ProcessStartInfo(executable)
        {
            CreateNoWindow = true, UseShellExecute = false,
            RedirectStandardInput = true, RedirectStandardOutput = true,
        };
        if (Path.GetFileNameWithoutExtension(executable).Equals("dotnet", StringComparison.OrdinalIgnoreCase))
            info.ArgumentList.Add(typeof(SensorHost).Assembly.Location);
        info.ArgumentList.Add("--sensor-host");
        info.ArgumentList.Add(gpu ? "gpu" : "cpu");
        return info;
    }
}

internal interface ISensorChannel : IDisposable
{
    Task<HwSample> ReadAsync();
}

internal sealed class SensorChannel(bool gpu) : ISensorChannel
{
    private readonly Process _process = Process.Start(SensorHost.StartInfo(
        Environment.ProcessPath ?? throw new IOException("Unknown host executable."), gpu))
        ?? throw new IOException("Cannot start sensor host.");

    public async Task<HwSample> ReadAsync()
    {
        await _process.StandardInput.WriteLineAsync("sample").ConfigureAwait(false);
        string line = await _process.StandardOutput.ReadLineAsync().ConfigureAwait(false)
            ?? throw new EndOfStreamException("Sensor host exited.");
        return JsonSerializer.Deserialize<HwSample>(line);
    }

    public void Dispose()
    {
        try
        {
            _process.StandardInput.Close();
            if (!_process.WaitForExit(250)) _process.Kill();
        }
        catch (Exception) { try { _process.Kill(); } catch (Exception) {} }
        finally { _process.Dispose(); }
    }
}

internal sealed class SensorSupervisor(Func<ISensorChannel> start, TimeProvider time,
    TimeSpan timeout, TimeSpan cooldown, ILogger? log = null, string name = "CPU") : IDisposable
{
    private ISensorChannel? _channel;
    private long? _failed;
    private bool _disposed;
    private readonly Lock _gate = new();

    // Only the sampler issues calls. A late response belongs to the failed process, never to its successor.
    public async Task<HwSample> PollAsync()
    {
        try
        {
            ISensorChannel channel;
            lock (_gate)
            {
                if (_disposed || (_failed is long at && time.GetElapsedTime(at) < cooldown)) return default;
                channel = _channel ??= start();
            }
            var sample = await channel.ReadAsync().WaitAsync(timeout).ConfigureAwait(false);
            if (_failed.HasValue) log?.LogInformation("{Name} sensor host recovered", name);
            _failed = null;
            return sample;
        }
        catch (Exception ex)
        {
            lock (_gate)
            {
                if (!_failed.HasValue && !_disposed) log?.LogWarning(ex, "{Name} sensor host unavailable. Retrying after cooldown.", name);
                _failed = time.GetTimestamp();
                _channel?.Dispose();
                _channel = null;
            }
            return default;
        }
    }

    public void Dispose()
    {
        lock (_gate)
        {
            _disposed = true;
            _channel?.Dispose();
            _channel = null;
        }
    }
}

internal sealed class IsolatedHardwareSensors : IHardwareSensors
{
    private readonly SensorSupervisor _cpu;
    private readonly SensorSupervisor? _gpu;
    private readonly TimeProvider _time;
    private Task<HwSample>? _pending;
    private DateTimeOffset _requested;

    public IsolatedHardwareSensors(ILogger<IsolatedHardwareSensors> log) : this(
        new SensorSupervisor(() => new SensorChannel(false), TimeProvider.System, TimeSpan.FromSeconds(3), TimeSpan.FromSeconds(10), log),
        SensorHost.Enabled(true) ? new SensorSupervisor(() => new SensorChannel(true), TimeProvider.System,
            TimeSpan.FromSeconds(3), TimeSpan.FromMinutes(5), log, "GPU") : null, TimeProvider.System) {}

    internal IsolatedHardwareSensors(SensorSupervisor cpu, SensorSupervisor? gpu, TimeProvider time)
    {
        _cpu = cpu;
        _gpu = gpu;
        _time = time;
    }

    public bool TryRead(out HwSample sample)
    {
        sample = _cpu.PollAsync().GetAwaiter().GetResult() with { GpuTempC = 0 };
        if (_gpu is not null && (_pending is null || _pending.IsCompleted))
        {
            var now = _time.GetUtcNow();
            // Discard a reading that predates a resume, or whose clock moved backwards.
            if (_pending is { IsCompletedSuccessfully: true } && now >= _requested &&
                now - _requested < TimeSpan.FromSeconds(3) && _pending.Result.GpuTempC is > 0 and <= 150)
                sample = sample with { GpuTempC = _pending.Result.GpuTempC };
            _requested = now;
            _pending = _gpu.PollAsync();
        }
        return sample != default;
    }

    public void Dispose()
    {
        _gpu?.Dispose();
        _cpu.Dispose();
    }
}
