# Read a turn in Insights

On desktop and web, **Steps** shows what happened in a turn and when.

The lanes at the top have one line for each type of work: your waits, the model, subagents, files read, files changed, and commands. The number at the start of a lane is its total time. A red end on a command shows that it failed. A number in a command counts the runs of the tests or checks in the turn.

Each row below the lanes is one step, at the place where it ran in the turn. The time that the model used to think or to write a call shows before the step. When the turn has more than 40 steps, the steps that read or change files one after the other are one row, for example **5 files**. Select the row to open it.

To show only a part of the turn, drag across the lanes. Drag a handle to change one end. Push Esc to show the full turn again.

| Key | Action |
| --- | --- |
| Up, Down | Move to the previous or the next row |
| Home, End | Move to the first or the last row |
| Right, Left | Open or close a row with more steps |
| Enter | Select the step, or open the row |
| Esc | Close the step, then the turn |

A link to one step opens the rows that contain it and selects it. Solus does not show its own setup steps. To see them, select **Show Solus setup steps** in the **⋯** menu.
