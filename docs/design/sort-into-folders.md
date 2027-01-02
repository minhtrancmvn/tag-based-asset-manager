# Sort items into folders by a tag

Status: built on 2027-01-02 on `feature/library-tools`. The owner gave six free hours and left the choice open, so the decisions below were not approved beforehand.

## Problem

Downloads collect in one folder and get tags there. Later they should be in folders, for other programs, for a slicer's file window, or for a drive that somebody else opens without this app. Today that means making each folder, filtering by each tag and moving, one tag after the other.

## What the user sees

With two or more items of one folder selected, the row menu has **Sort into folders by tag…**. The window asks for the tag group (`category`, `material`, …; the one that most of them have comes first) and lists one folder per tag: `toys, new folder · 12 items`. Each name can be changed. Below it, **2 items stay here** unfolds to say which and why. **Move 30 items** does it, with the number of finished folders and **Stop**. The line below the list then says `Moved 30 items into 4 folders` with **Undo**.

## Decisions

| Question | Decision | Reason |
|---|---|---|
| Items with two tags of the group | They stay | The app can't know which folder is meant, and a file can't be in both |
| Items without a tag of the group | They stay | An extra folder "other" would only move the mess |
| A folder of that name exists | It is used | That is what somebody who sorts again next week wants |
| It already has a file of that name | That file stays where it is | Nothing is ever replaced |
| Tags like `category:home/wall` | One folder `home-wall` | A slash can't be in a name, and making folders inside folders would be a guess |
| Two tags, the same folder name typed | Both go into one folder | So `toy` and `toys` can be put together |
| Subtitles | They go with their video | As in every other move |
| Tags | They stay on the items | Folders and tags answer different questions, and searching goes on working |
| An error half way | It ends there; what is moved stays and can be undone | The same as for a move of several items |
| Undo | One step for all folders; new folders stay, empty | Undo of a move never deletes a folder. **Find empty folders** lists them |
