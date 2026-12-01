# VS Code syntax themes

Open **Settings → Appearance** to import a VS Code color theme. On desktop and
web, find **VS Code syntax themes** under **Custom theme**. On iOS and Android,
find the import rows under **Code & Diffs**.

Choose a JSON or JSONC theme file for **Light syntax theme** or **Dark syntax theme**.
You can import a different file for each mode. In System mode, Solus uses the
import for the current system appearance. Use **Reset** to restore the default
syntax colors for that mode.

The import applies token foreground colors and the editor text color to code
blocks, source previews, diffs, and pull request code. The Solus interface
colors, code backgrounds, and diff markers still come from Solus appearance
settings. The imported colors follow the same sync settings as other personal
appearance choices.

Choose a self-contained color theme file with inline token colors. Solus does
not follow theme includes or external token files. Solus maps simple TextMate
scopes to the token types each renderer supports. Context selectors, semantic
token rules, and font styles are outside this import.
