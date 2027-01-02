# AJ Institutional Trading Platform

Professional algorithmic trading platform with institutional-grade features.

## Quick Install

<p align="center">
  <a href="https://ajayrayaprolu.github.io/aj-institutional-trading-platform/?os=windows"><img src="docs/install/windows.svg" alt="Windows" height="44"></a>
  <a href="https://ajayrayaprolu.github.io/aj-institutional-trading-platform/?os=macos"><img src="docs/install/macos.svg" alt="macOS" height="44"></a>
  <a href="https://ajayrayaprolu.github.io/aj-institutional-trading-platform/?os=ubuntu"><img src="docs/install/ubuntu.svg" alt="Ubuntu" height="44"></a>
  <a href="https://ajayrayaprolu.github.io/aj-institutional-trading-platform/?os=server"><img src="docs/install/server.svg" alt="Server" height="44"></a>
</p>

**Windows (PowerShell)**

```powershell
irm https://raw.githubusercontent.com/ajayrayaprolu/aj-institutional-trading-platform/main/Deployment_Kit_v1.1/Run-AJ-Invoke-Deployment.ps1 | iex
```

**macOS / Ubuntu / Server**

```bash
curl -fsSL https://raw.githubusercontent.com/ajayrayaprolu/aj-institutional-trading-platform/main/Deployment_Kit_v1.1/Run-AJ-Production-Linux-Deploy.py -o aj-deploy.py && python3 aj-deploy.py
```

Run the same command again to update. For Server, choose option 3 in the menu.

---

## Features

- **Institutional-grade trading** - Multi-broker support (Fyers, Zerodha, Angel One, Upstox, Dhan, AliceBlue, ICICI Direct, 5Paisa, Kotak)
- **Strategy Builder** - Visual drag-and-drop strategy creation with SMC, ICT, and custom indicators
- **Real-time data** - WebSocket-based live market data with <50ms latency
- **Risk management** - Position sizing, portfolio-level risk controls, drawdown protection
- **Backtesting** - High-performance vectorized backtesting engine
- **Production deployment** - HTTPS reverse proxy, TLS certificates, systemd/Windows service integration

## Deployment Options

| Platform | Command | Description |
|----------|---------|-------------|
| Windows (Local) | `Run-AJ-Invoke-Deployment.ps1` | Interactive menu: Audit, Local Deploy, Hosted Deploy, Diagnostics |
| Linux/macOS (Local) | `python3 Run-AJ-Production-Linux-Deploy.py` | Same interactive menu for local deployment |
| Hosted Server | Option 3 in menu | Production deployment with public DNS, Let's Encrypt SSL |

## Manual Download

If you prefer to download first:
```bash
# Clone the repository
git clone https://github.com/ajayrayaprolu/aj-institutional-trading-platform.git
cd aj-institutional-trading-platform/Deployment_Kit_v1.1

# Windows (after download)
.\Run-AJ-Invoke-Deployment.ps1

# Linux/macOS
python3 Run-AJ-Production-Linux-Deploy.py
```

## Requirements

- **Windows**: Windows 10/11, PowerShell 5.1+, Administrator rights for installation
- **Linux/macOS**: Python 3.8+, sudo access for port 443 binding
- **Node.js**: 20+ (installed automatically by deployment scripts)
- **Memory**: 4GB RAM minimum, 8GB recommended
- **Disk**: 2GB free space

## Documentation

- [Deployment Guide](docs/DEPLOYMENT.md)
- [Architecture Overview](docs/ARCHITECTURE.md)
- [API Reference](docs/API.md)
- [Strategy Development](docs/STRATEGIES.md)

## License

Proprietary - AJ Institutional Trading Platform