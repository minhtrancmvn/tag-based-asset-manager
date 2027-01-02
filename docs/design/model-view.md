# Sides, turning and measuring in the 3D view

Status: built on 2027-01-02 on `feature/library-tools`. The owner gave six free hours and left the choice open, so the decisions below were not approved beforehand.

## Problem

Whether a part is the right one is often a question of one measure: the hole for the screw, the width of the slot. The preview only named the size of the whole model, so the slicer had to be opened for it. Models from other programs also lie on their back, and an exact look from above was hard to get with the mouse.

## What the user sees

Below the 3D view in the preview window: **Front**, **Side**, **Top**, **Bottom**, **Turn**, **Measure** and **Reset view**. While measuring, two clicks on the model show the distance and how far apart the points are along X, Y and Z.

## Decisions

| Question | Decision | Reason |
|---|---|---|
| Where | In the preview window only | The details panel has room for one button |
| Turning | A quarter turn forward each time, only on screen | The file is never changed; three more presses lead back |
| Turned size | Shown as the model now stands | It is the size on the printer |
| Points | Where the click meets the surface, not pulled to corners | Pulling to a corner of a fine mesh says nothing |
| Dragging while measuring | Turns the view as always | The second point is often on the other side |
| Files without a unit | The distance says "(assumed)", as the size does | STL and OBJ don't name their unit |
