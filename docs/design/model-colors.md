# Models in their colors

Status: built on 2027-01-02 on `feature/library-tools`. The owner gave six free hours and left the choice open, so the decisions below were not approved beforehand.

## Problem

A project for a printer with several filaments looked like one grey block. Two color versions of the same model could not be told apart, and a part that is only a helper for the slicer hid the model inside it.

## What the user sees

A model with two colors or more is drawn in them, in the details panel, the preview window, on cards, in the list and inside a ZIP. Everything else is grey as before.

## Where the colors come from

1. A slicer project: the list of filament colors, the filament of each object and part, and the painting. Bambu Studio and OrcaSlicer name parts, PrusaSlicer names ranges of triangles.
2. Otherwise the materials and color groups of the 3MF itself.
3. In a GLB the base color of each material. A surface with a picture stays grey, since pictures are not drawn.

## Decisions

| Question | Decision | Reason |
|---|---|---|
| A single color | Stays grey | The color of the one filament says little, and a black model would be hard to see |
| Black | Drawn as a very dark grey | Without any reflection the edges vanish |
| Painted triangles that are split into smaller pieces | The whole triangle gets the color that covers most of it | The slicers' way of splitting is not documented; on fine meshes the difference can't be seen, on large flat faces the edge of the painting is coarse |
| Modifiers, support blockers, cut-outs | Not drawn when the project names its filaments | They are not printed and hide what is |
| Settings that can't be read | The model is drawn without colors | The shape matters more |
| Number of colors | At most 255, the rest grey | Each color is drawn on its own |
| Kept card pictures | Drawn again once | They were grey |
| Limits | Settings up to 8 MiB each; the limits for models stay | A damaged file must not fill the memory |
