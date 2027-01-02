# PLY and GLB models

Status: built on 2027-01-02 on `feature/library-tools`. The owner gave six free hours and left the choice open, so the decisions below were not approved beforehand.

## Problem

Scanner apps on phones save PLY or GLB, and some model sites offer GLB. Both showed only an icon.

## Decisions

| Question | Decision | Reason |
|---|---|---|
| Colors | None, grey like all models | The view is for recognising a shape, and one look for all formats |
| Units of a GLB | Metres, as the format says, marked as assumed | The size is right for files that keep to the format, and the mark warns about the others |
| Orientation | Turned so that up is up | glTF has y pointing up, printers z |
| `.gltf` | Not read | It points to other files, and a preview reads only the file that was chosen |
| Draco and other packing | Named in a message | It needs a large library of its own |
| Point clouds | Named in a message | There is no surface to draw |

## Tried with

Suzanne, the monkey head of Blender 5.3, exported as binary PLY, text PLY, GLB, GLB with Draco and STL.
