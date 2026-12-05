import { FILE_TREE_ICON_COLOR_CSS } from "@solus/client-core/file-icons";

export const FILE_TREE_THEME_CSS = `
  ${FILE_TREE_ICON_COLOR_CSS}
  [data-file-tree-search-input] {
    --trees-focus-ring-width: 1px;
  }
  [data-icon-name='file-tree-icon-chevron'] {
    width: calc(var(--trees-font-size) * 1.1);
    height: calc(var(--trees-font-size) * 1.1);
  }
`
