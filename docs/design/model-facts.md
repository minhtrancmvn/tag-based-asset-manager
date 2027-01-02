# What model files say about themselves

Status: built on 2027-01-02 on `feature/library-tools`. The owner gave six free hours and left the choice open, so the decisions below were not approved beforehand.

## Problem

A 3MF from a model site holds its title, who made it, under which license, and often a description with print settings. A sliced project knows how long it prints. None of it was shown, and the license is exactly what is missing when somebody asks whether a print may be sold. Sliced `.gcode.3mf` files only said "no shapes to show". FreeCAD and Blender files had no picture at all, although one is stored in them.

## What the user sees

- Below the 3D view of a 3MF: title, designer, license, print time, filament, layers, nozzle, printer and program, as far as known. A long description can be opened.
- **Add designer to notes** writes title, designer and license into the notes, where search finds them. Undo is offered.
- A 3MF without shapes, or with too many, shows the picture stored in it. So does its card.
- FreeCAD and Blender files show their stored picture, on cards too.

## Decisions

| Question | Decision | Reason |
|---|---|---|
| Designer and license as tags | No, notes on request | Names would flood the tag list, and a tag can still be added by hand |
| Picture or 3D view for a 3MF | The 3D view while it can be drawn | It can be turned, and it shows the shape that is really in the file |
| HTML in descriptions | Only its text and line ends | Nothing from a file is ever shown as HTML |
| Which filament | What was used when sliced, else what the project is set to | Slicers list every loaded spool |
| Compressed Blender files | A message | It needs another library; Blender doesn't compress unless told to |

## Tried with

Files from Bambu Studio's own folder, a file saved by Blender 5.3, and ones made by hand after what Bambu Studio, PrusaSlicer and FreeCAD write. No FreeCAD file from a real installation was at hand.
