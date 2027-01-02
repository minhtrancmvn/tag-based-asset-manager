# Choose from where a card shows a model

Status: built on 2027-01-02 on `feature/library-tools`. The owner gave six free hours and left the choice open, so the decisions below were not approved beforehand.

## Problem

Every card shows its model from the same corner: front, right, a little above. Many downloaded models face the other way or lie on their faces, because that prints best. Their cards show a back or a flat bottom, and a folder of figures looks like a folder of stones.

## What the user sees

The preview window of a 3D model has **Use on card** beside **Turn** and **Measure**. It takes the direction from which the model is looked at now, and how it was turned, and says "The card shows it from here now." The card, the picture in the list and the card of the folder change at once. After **Reset view** the same button goes back to the usual view.

## Decisions

| Question | Decision | Reason |
|---|---|---|
| Zoom | Not kept; the whole model is always in the picture | A card with a part of a model is hard to recognize |
| Where it is kept | On this computer, by path | It is only about how something looks here, and says nothing about the file |
| Rename and move | The view goes along | Like favorites and folder pictures |
| The file changes | The view stays and the picture is drawn again | A new version usually faces the same way |
| Finding the best side by itself | No | It would be wrong often enough, and turning it takes two clicks |
| The viewer itself | Still opens with the usual view | Otherwise nobody could see that a card was changed |
