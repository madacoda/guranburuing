# Exo Sagittarius Crucible (`#event/godslayer`) Architecture & Rerun Guide

Reference specification for automated farming of **Exo Sagittarius Crucible** (`Lvl 120`, `Lvl 155`, and `Lvl 180`).

---

## 1. Quest Catalog & Templates

| Tier | Quest ID | HP | AP | Template | Strategy | Verified Speed |
| :--- | :---: | :---: | :---: | :--- | :--- | :---: |
| **Lvl 120** | `903711/3` | ~110M | 50 | `templates/exo-sagittarius-120.json` | Fire Sumaibito + Yatima (Sun + Alanaan Swap) 1T–2T NA burst | ~16s |
| **Lvl 155** | `903781/3` | 319.8M | 50 | `templates/exo-sagittarius-155.json` | Fire Sumaibito + Yatima + Alanaan + Percival + Zeta 3T NA burst | ~42s |
| **Lvl 180** | `903831/3` | 471.5M | 50 | `templates/exo-sagittarius-180.json` | Fire Onmyoji (`Higurashi Lv230` + `Ultima Blade` + `Active Lord of Flames` + `2x Overrider`) 7T–8T CA/Burst | ~123–139s |

> **10-Weapon Deck Rule**: Exo Crucible enforces standard 10-weapon grids (`Set A` / `Set B`); 13-weapon `Extra` grids cannot be selected.

---

## 2. Lvl 180 Boss Mechanics (`471,500,000 HP`, `DEF 25`)

1. **`Gilded Crest` (`7384_N`)**: Gains `+1` stack per ally **normal attack** (max 10); clears 5 every 2 turns. Reaching 10 queues **`Golden Astro Telos`** (`900%` Wind AoE, full buff dispel, `+3t` damage-skill CD extend, Slash, supplemental DMG taken — ignores Dodge/Blind/Mirror Image/Veil, zeroed by **Percival S2 `Regieren` Grovel**).
   - Pure NA burst teams (Sumaibito) cap around ~270M in 2T and wipe to back-to-back `Golden Astro Telos`.
   - Holding `Percival S3` until post-50% keeps Gilded Crests `<= 6` all fight (`0` `Golden Astro Telos`).
2. **HP / CT Omens**:
   - **`Zodiac Extimus` (`~90%` / `~45%`)**: `380%` Wind AoE + Boss Double Strike + DEF/MA Up (`6107`, `1931`, `1442`, `1443`).
   - **`Astro Telos` (`~75%` / `~30%`)**: Wind AoE + full dispel + `+3t` damage-skill CD extend + Slash. Countered cleanly with **T4 `Percival S2` (Grovel = `0` DMG)**.
   - **`Crotus` (`~60%` / CT Max)**: 9-hit random Wind DMG (`1620%`) + MA Down + Echo (`1383`) + Supplemental (`6711`) + Dispel Cancel (`6549`). Countered cleanly on T5 with **`Sandira S3` (`Unbreakable Stampede` — 100% DMG Immunity + 100% FC)**.
3. **50% Trigger**: Resets boss debuffs and drops CT from `3/3` to `2/2`.

---

## 3. Lvl 180 Optimal Grid & Rotation (`templates/exo-sagittarius-180.json`)

### Recommended Fire CA/Hybrid Shell (Deck 11)
- **Class**: `Onmyoji` (`Miserable Mist`, `Shikigami: Mizuchi`, `Celestial Genesis`)
- **Party**: `Percival (Grand)` / `Sandira` / `Zeta (Grand)` | Backline: `Michael (Grand)`, `Alanaan (FLB)`
- **Summons**: `Versusia` (Main), `Beelzebub` (Slot 2), `Triple Zero` (Slot 3), `Michael` (Slot 4), `Yatima` (Slot 5) | Sub: `The Sun`, `Belial` | Support: `Agni`
- **10-Weapon Grid**:
  - **4 Katanas** (activates **`Lord of Flames`** `+40% EX ATK / +25% DEF / +7% Special DMG Cap`): `Higurashi (Lv230 Transcended)` MH + `Ultima Blade (Lv200, CA Cap + 25% Seraphic)` + `Ixaba` + `Sennen Goji`
  - **2 Spears**: `2x Overrider (FLB)`
  - **3 Axes**: `Sol Remnant (ULB)` + `Crimson Scale` + `Scythe of Renunciation (Lv210, γ CA Cap + Stamina III)`
  - **1 Sabre**: `Lord of Flames`

> **Critical Grid Invariant**: Never use `Scythe of Repudiation` (`Falsehood`) on CA setups (disables charge bar gain on NA), and always keep **4 matching weapon types** (4 Katanas via `Ultima Blade`) so `Lord of Flames` stays active (`+46.5%` Advantage DMG jump vs broken 3-Katana grid).

### Turn-by-Turn Scripted Flow
- **T1**: `Sandira S2` -> `Zeta S1/S2/S3` -> `Attack` -> `Reload` (`~91–92%`, 4 crests).
- **T2**: `wait 2500ms` -> `Mist` -> `Talisman` -> `Mizuchi` -> `Sandira S1` -> `Percy S1` -> `Attack` -> `Reload` (**5-chain Higurashi Lv230** `-62M to -66.8M`, `~77–78%`).
- **T3**: `wait 4800ms` -> `Attack` -> `Reload` (**5-chain Higurashi Lv230** `-62M`, `~64–65%`).
- **T4**: `wait 4500ms` -> `Percy S2 (Grovel)` -> `Michael (Slot 4, +30% Bar + Delay)` -> `Reload` -> `Attack` -> `Reload` (`0` DMG vs `Astro Telos`, `~57–58%`).
- **T5**: `wait 2500ms` -> `Sandira S3 (100% DMG Immunity + 100% FC)` -> `Celestial Genesis` -> `Beelzebub (Slot 2)` -> `Reload` -> `Fatal Chain` -> `Attack` -> `Reload` (6-chain crosses `50%` at `100% HP`, `~44–45%`).
- **T6**: `wait 4500ms` -> `Mizuchi` (absorbs lockout) -> `Triple Zero (Slot 3)` -> `Reload` -> `Attack` -> `Reload` (`-80M to -102.9M`, `~23–25%`).
- **T7**: `wait 3800ms` -> `Mist` -> `Zeta S2/S3` (optional) -> `Percy S3 (Koenig Dekret)` -> `Reload` -> `exit_if_dead` -> `Attack` -> `Reload` -> `exit_if_dead` (kills on T7 or leaves `2–4%`).
- **T8 (Optional Safety Fallback)**: `wait 3500ms` -> `Attack` -> `Reload` -> `confirm_result`.

---

## 4. Verification Telemetry & Commands

- **Live Verification (`bun src/cli/run-workflow.ts acc1 exo-sagittarius-180 2`)**:
  - Run 1: `139.4s` (`PERFECT ✅`, `49/50` confirmed, `0` failures, `confirm_result 151ms`)
  - Run 2: `138.6s` (`PERFECT ✅`, `50/50` confirmed, `0` failures)
  - Best 7-Turn Kill Benchmark: `123.0s` (`46/46` confirmed, `0` failures)
  - `bun run step:audit exo-sagittarius-180`: `Runs: 2 | Clean Streak: 2`, `100%` pass rate on all ensured skills/summons.

```bash
# Run Exo Sagittarius Crucible presets
bun run exo-sagi             # Lvl 120 (1T–2T)
bun run exo-sagi:155         # Lvl 155 (3T)
bun run exo-sagi:180         # Lvl 180 (7T–8T Higurashi Lv230)
bun run exo-sagi:180:windowed
```
