# What a print file says about the print

Status: built on 2027-01-02 on `feature/library-tools`. The owner gave six free hours and left the choice open, so the decisions below were not approved beforehand.

## Problem

A library of models also holds files sliced for a printer. `part_0.2mm_PLA_MK4_1h42m.gcode` says something, `part_final2.gcode` nothing. The app showed the first 64 KiB of text, which is mostly the picture written as letters. Yet the slicer notes in the file how long it prints, how much filament it takes and for which printer it is.

## What the user sees

- On the card: the slicer's picture of the print.
- In the details panel and the preview window: the picture, print time, filament (material, weight, length), layers, nozzle, printer and slicer. Lines the file says nothing about are left out.
- **Show G-code** opens the beginning of the text as before. A file without notes shows its text at once.
- `.bgcode`, the binary form of Prusa printers, now has a preview as well.

## Decisions

| Question | Decision | Reason |
|---|---|---|
| How much is read | The first 4 MiB and the last 512 KiB; in `.bgcode` only the blocks before the moves | Slicers write their notes at both ends. A print file can have hundreds of MiB |
| Files only in the cloud | Not read, a message says to download them first | Opening a folder in Cards would otherwise download every print file in it |
| Several filaments | Only those with a weight above zero | Slicers list every filament that is loaded |
| Several pictures | The largest | The small ones are for the printer's screen |
| Two print times | The normal mode | The silent mode is an extra |
| Nothing known | The text as before | No preview got worse |

## How it works

`preview_print` resolves the row as other previews do. `print_facts.rs` collects `; name = value` and `; name: value` comments and then asks for the names each slicer uses: PrusaSlicer, SuperSlicer, OrcaSlicer, Bambu Studio, Cura and Simplify3D. The layout of `.bgcode` follows the [published specification](https://github.com/prusa3d/libbgcode/blob/main/doc/specifications.md); every size is checked and limited. The G-code itself is never interpreted.

## Left out

Sliced 3MF projects (`.gcode.3mf`), files for resin printers, drawing the path of the nozzle, and searching by print time or filament.
