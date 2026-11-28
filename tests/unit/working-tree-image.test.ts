import { expect, test } from 'bun:test'
import { parsePatchFiles } from '@pierre/diffs'
import { workingTreeImagePath } from '../../packages/workspace-ui/src/components/diff/lib/working-tree-image'

const files = parsePatchFiles(`diff --git a/added.png b/added.png
new file mode 100644
index 0000000..2222222
Binary files /dev/null and b/added.png differ
diff --git a/folder/changed.PNG b/folder/changed.PNG
index 1111111..2222222 100644
Binary files a/folder/changed.PNG and b/folder/changed.PNG differ
diff --git a/old.png b/new.png
similarity index 100%
rename from old.png
rename to new.png
diff --git a/deleted.png b/deleted.png
deleted file mode 100644
index 1111111..0000000
Binary files a/deleted.png and /dev/null differ
diff --git a/data.dat b/data.dat
index 1111111..2222222 100644
Binary files a/data.dat and b/data.dat differ
diff --git a/drawing.svg b/drawing.svg
index 1111111..2222222 100644
--- a/drawing.svg
+++ b/drawing.svg
@@ -1 +1 @@
-<svg></svg>
+<svg />
`)[0]!.files

test('working tree scopes preview added, modified and renamed images from the selected checkout', () => {
  for (const scope of ['branch', 'working-tree'] as const) {
    expect(files.map((file) => workingTreeImagePath(scope, '/checkouts/selected', file))).toEqual([
      '/checkouts/selected/added.png',
      '/checkouts/selected/folder/changed.PNG',
      '/checkouts/selected/new.png',
      null,
      null,
      null,
    ])
  }
  expect(workingTreeImagePath('branch', 'C:\\checkouts\\selected', files[1]!))
    .toBe('C:\\checkouts\\selected\\folder\\changed.PNG')
})

test('historical scopes and unknown checkout roots have no live image path', () => {
  for (const scope of ['session', 'turn', 'pr'] as const) {
    expect(workingTreeImagePath(scope, '/checkouts/selected', files[0]!)).toBeNull()
  }
  expect(workingTreeImagePath('branch', '~', files[0]!)).toBeNull()
  expect(workingTreeImagePath('branch', '/checkouts/selected', { ...files[0]!, name: '../outside.png' })).toBeNull()
})
