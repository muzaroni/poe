# Browser warrant scorer

The scoring rules, models and 3.30 catalog are pinned to [PoEMercPricer c269bff](https://github.com/Lisood/PoEMercPricer/tree/c269bff3d60018f8f9b1cd780272dbd067d6eeee). The browser wrapper supplies the full imported warrant and uses the desktop default for the Combatant projectile-speed assumption. The catalog include points to its checked-in snapshot. The original scoring modules are unchanged.

The checked-in WebAssembly binary lets the static site build without Rust. To rebuild from this directory in PowerShell:

```powershell
rustup target add wasm32-unknown-unknown
cargo build --locked --release --target wasm32-unknown-unknown
Copy-Item target/wasm32-unknown-unknown/release/warrant_scorer.wasm warrant_scorer.wasm
```

See the [upstream license and game data exclusions](../../../../public/licenses/PoEMercPricer-LICENSE.txt) and [upstream third-party notices](https://github.com/Lisood/PoEMercPricer/blob/c269bff3d60018f8f9b1cd780272dbd067d6eeee/THIRD_PARTY_NOTICES.md).
