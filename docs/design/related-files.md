# Files that belong together by their names

Status: built on 2027-01-02 on `feature/library-tools`. The owner gave six free hours and left the choice open, so the decisions below were not approved beforehand.

## Problem

One model is often several files: the STL, a 3MF project, the sliced print file, a photo of the print. They lie in different folders, and a tag such as `status:printed` set on one of them is missing on the others. Nothing in the app says that they belong together.

## What the user sees

For one selected file, the details panel has the list **Belongs together**: the other files of that name, with their folder when it is another one. A click shows the file in its folder. When the selected file has tags that the others lack, a button adds them, and Undo takes them back.

## Rules

- The same name with another extension. Upper and lower case don't matter.
- A print file, a sliced 3MF or a picture also goes with a model when its name starts with the model's name followed by a space or one of `_ - . ( [ +`. Slicers write their files that way: `Dragon_0.2mm_PLA_MK4_2h15m.gcode`.
- The longest model name wins: `dragon_head_0.2mm.gcode` goes with `dragon_head.stl`, not with `dragon.stl`. A model's name needs at least four letters for this.
- Files in other folders are left out when there are more than 12. A name such as `base` or `part1` is in every folder and says nothing.

## Decisions

| Question | Decision | Reason |
|---|---|---|
| Where it is stored | Nowhere | It follows from the names, so it is always current, also after a rename |
| Adding tags by itself | No, only on the button | A print file can rightly have other tags than its model |
| Models named after other models, such as `dragon_head.stl` beside `dragon.stl` | Not listed | In a folder of parts everything would belong to everything |
| Looking into the files | No | Reading every 3MF of a library for its source file would take long, and most don't say |
