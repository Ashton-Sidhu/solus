import { afterAll, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { compile, compileModule } from 'svelte/compiler'
import ts from 'typescript'

const directory = mkdtempSync(join(tmpdir(), 'solus-ui-lifecycle-'))
afterAll(() => rmSync(directory, { recursive: true, force: true }))
const root = new URL('../../', import.meta.url)
const internal = new URL('node_modules/svelte/src/internal/client/index.js', root).href
const client = new URL('node_modules/svelte/src/index-client.js', root).href
const transpiler = new Bun.Transpiler({ loader: 'ts' })

function executable(code: string): string {
  return code.replaceAll(/(['"])svelte\/internal\/client\1/g, JSON.stringify(internal))
    .replaceAll(/(['"])svelte\1/g, JSON.stringify(client))
    .replaceAll(/import ['"]svelte\/internal\/disclose-version['"];?/g, '')
    .replaceAll(/(['"])svelte\/internal\/flags\/(\w+)\1/g, (_, _quote, flag) =>
      JSON.stringify(new URL(`node_modules/svelte/src/internal/flags/${flag}.js`, root).href))
}

async function run(name: string, code: string) {
  const path = join(directory, `${name}.mjs`)
  writeFileSync(path, code)
  // Each renderer has its own DOM and Svelte runtime; globals never leak into other tests.
  const process = Bun.spawn([processExecPath, path], { stdout: 'pipe', stderr: 'pipe' })
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(process.stdout).text(), new Response(process.stderr).text(), process.exited,
  ])
  expect({ exitCode, stderr, stdout }).toEqual({ exitCode: 0, stderr: '', stdout: '' })
}
const processExecPath = process.execPath

test('closing the task link dialog returns focus to the session input', async () => {
  const directoryPath = 'packages/workspace-ui/src/components/session/'
  const prompts = readFileSync(new URL(directoryPath + 'SessionLinkPrompts.svelte', root), 'utf8')
  const dialog = readFileSync(new URL(directoryPath + 'LinkSessionTaskDialog.svelte', root), 'utf8')
  // Keep the production prompt and modal dismissal. The task list and host
  // search do not take part in closing the modal.
  const close = dialog.slice(dialog.indexOf('  function close()'), dialog.indexOf('  async function pick('))
  const backdrop = dialog.slice(dialog.indexOf('<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->'), dialog.lastIndexOf('{/if}'))
  writeFileSync(join(directory, 'task-link-dialog.mjs'), executable(compile(`
    <script lang="ts">
      let { tabId, onClose } = $props();
      let dialogEl = $state(null);
      function requestInputFocus(target) {
        window.dispatchEvent(new CustomEvent('solus:focus-input', { detail: target }));
      }
      ${close}
    </script>
    {#snippet taskList()}<input aria-label="Search issues" />{/snippet}
    ${backdrop}
  `, { generate: 'client' }).js.code))
  const promptsPath = join(directory, 'session-link-prompts.mjs')
  writeFileSync(promptsPath, executable(compile(prompts
    .replace('import { getWorkspaceContext } from "../../contexts";', 'let { workspace } = $props();')
    .replace('getWorkspaceContext()', 'workspace')
    .replace('./LinkSessionTaskDialog.svelte', './task-link-dialog.mjs'),
  { generate: 'client' }).js.code))
  const fixture = join(directory, 'task-link-fixture.mjs')
  writeFileSync(fixture, executable(compile(`
    <script>
      import Prompts from ${JSON.stringify(promptsPath)};
      let { onWorkspace } = $props();
      let workspace = $state({ ui: { linkPrompt: null }, tabs: { session: {} } });
      onWorkspace(workspace);
    </script>
    <Prompts {workspace} />
  `, { generate: 'client' }).js.code))
  await run('task-link-focus', `
    import assert from 'node:assert/strict';
    import { JSDOM } from ${JSON.stringify(new URL('node_modules/jsdom/lib/api.js', root).href)};
    const dom = new JSDOM('<!doctype html><body></body>');
    for (const key of ['window', 'document', 'Node', 'Element', 'HTMLElement', 'Text', 'Comment', 'Event', 'CustomEvent']) {
      globalThis[key] = dom.window[key];
    }
    const { mount, unmount, flushSync } = await import(${JSON.stringify(client)});
    const { default: Fixture } = await import(${JSON.stringify(fixture)});
    // Load the fixture dialog before opening the prompt so the await block
    // only needs to finish its microtasks.
    await import(${JSON.stringify(join(directory, 'task-link-dialog.mjs'))});
    let workspace;
    const app = mount(Fixture, { target: document.body, props: { onWorkspace: (value) => { workspace = value; } } });
    const focusRequests = [];
    window.addEventListener('solus:focus-input', (event) => focusRequests.push(event.detail));
    for (const dismiss of [
      (modal) => modal.querySelector('input').dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })),
      (modal) => modal.parentElement.click(),
    ]) {
      workspace.ui.linkPrompt = { kind: 'session-task', tabId: 'session' };
      flushSync();
      await new Promise((resolve) => setTimeout(resolve, 0));
      flushSync();
      dismiss(document.querySelector('[role="dialog"]'));
      flushSync();
      assert.equal(workspace.ui.linkPrompt, null);
      assert.equal(document.querySelector('[role="dialog"]'), null);
      assert.deepEqual(focusRequests.splice(0), [{ tabId: 'session' }]);
    }
    await unmount(app);
  `)
})

test('changing the default model keeps focus on its visible icon button', async () => {
  const source = readFileSync(new URL('packages/workspace-ui/src/components/settings/ProviderInstanceModels.svelte', root), 'utf8')
  const start = source.indexOf('{#snippet defaultButton(')
  // Use a native button and a simple star to test the production action and
  // focus without loading the shared button or icon components.
  const snippet = source.slice(start, source.indexOf('{/snippet}', start) + '{/snippet}'.length)
    .replaceAll('<Button', '<button').replaceAll('</Button>', '</button>').replace(/<Star[^>]*\/>/, '<span>star</span>')
  const fixture = compile(`<script lang="ts">
    let settings = $state({ defaultModels: { codex: '' } });
    const instance = { provider: 'codex' };
    const defaultModelId = $derived(settings.defaultModels.codex || 'built-in');
    const workspace = { config: { setDefaultModel(provider, model) { settings.defaultModels[provider] = model; } } };
    function makeDefault(model) { workspace.config.setDefaultModel('codex', model); }
  </script>
  ${snippet}
  {@render defaultButton('chosen', 'Chosen model')}`, { filename: 'default-model-menu.svelte', generate: 'client' }).js.code
  const fixturePath = join(directory, 'default-model-menu.mjs')
  writeFileSync(fixturePath, executable(fixture))
  await run('default-model-focus', `
    import assert from 'node:assert/strict';
    import { JSDOM } from ${JSON.stringify(new URL('node_modules/jsdom/lib/api.js', root).href)};
    const dom = new JSDOM('<!doctype html><body></body>');
    for (const key of ['window', 'document', 'Node', 'Element', 'HTMLElement', 'Text', 'Comment', 'Event', 'CustomEvent']) {
      globalThis[key] = dom.window[key];
    }
    const { mount, unmount, flushSync } = await import(${JSON.stringify(client)});
    const { default: Menu } = await import(${JSON.stringify(fixturePath)});
    const menu = mount(Menu, { target: document.body });
    flushSync();
    const item = document.querySelector('button');
    item.focus();
    item.click(); flushSync();
    assert.equal(item.getAttribute('aria-label'), 'Use built-in default');
    assert.equal(item.getAttribute('aria-pressed'), 'true');
    assert.equal(document.activeElement, item, 'changing the default must not remove the focused item');
    item.click(); flushSync();
    assert.equal(item.getAttribute('aria-label'), 'Make Chosen model default');
    assert.equal(item.getAttribute('aria-pressed'), 'false');
    assert.equal(document.activeElement, item, 'clearing the default must also keep focus');
    await unmount(menu);
  `)
})

test('same-number PRs load once for each host and project scope', async () => {
  const source = readFileSync(new URL('packages/workspace-ui/src/components/project-panel/GitSection.svelte', root), 'utf8')
  const script = source.slice(source.indexOf('>') + 1, source.indexOf('</script>'))
  const ast = ts.createSourceFile('GitSection.ts', script, ts.ScriptTarget.Latest, true)
  const index = ast.statements.findIndex((statement) => ts.isVariableStatement(statement) &&
    statement.declarationList.declarations.some((declaration) => declaration.name.getText(ast) === 'requestedChecksFor'))
  if (index < 0) throw new Error('Missing checks request lifecycle')
  // Execute the production guard and effect, with a recording host boundary.
  const effect = ast.statements.slice(index, index + 2).map((statement) => statement.getText(ast)).join('\n')
  const harness = `
    import assert from 'node:assert/strict';
    import { flushSync, untrack } from 'svelte';
    import { projectScopeOf } from ${JSON.stringify(new URL('packages/contracts/src/types.ts', root).href)};
    import { cardPullRequests, checksReads } from ${JSON.stringify(new URL('packages/workspace-ui/src/components/project-panel/lib/card-pull-requests.ts', root).href)};
    import { pullRequestFixture } from ${JSON.stringify(new URL('tests/unit/__fixtures__/pull-request.ts', root).href)};
    let activePr = $state(pullRequestFixture(7));
    let prServerId = $state('first-host');
    let env = $state({ cwd: '/first-project', checkout: null });
    const sourceId = 'mounted-tab';
    const active = true;
    const prApi = {};
    const calls = [];
    // A new context object on every session event, as the real builder makes.
    let sessionEvents = $state(0);
    const session = { ctxForEnvironment(cwd) { void sessionEvents; return { session: { projectPath: cwd, workingDirectory: cwd } } } };
    const prProjectScope = $derived(projectScopeOf(session.ctxForEnvironment(env.cwd).session));
    const cardPrs = $derived(cardPullRequests({
      branchPr: activePr, links: [], projectCtx: session.ctxForEnvironment(env.cwd),
      projectRepository: null, primaryRemoteUrl: null, prIn: () => null,
    }));
    const pullRequests = { checks: { async load(api, serverId, ctx, numbers) {
      calls.push([serverId, projectScopeOf(ctx.session), numbers[0]]);
    } } };
    const destroy = $effect.root(() => { ${effect} });
    flushSync();
    activePr = pullRequestFixture(7); flushSync();
    sessionEvents++; flushSync();
    assert.equal(calls.length, 1);
    env.cwd = '/second-project'; flushSync();
    prServerId = 'second-host'; flushSync();
    activePr = pullRequestFixture(8); flushSync();
    activePr = null; flushSync();
    assert.deepEqual(calls, [
      ['first-host', '/first-project', 7], ['first-host', '/second-project', 7],
      ['second-host', '/second-project', 7], ['second-host', '/second-project', 8]
    ]);
    destroy();
  `
  await run('checks', executable(compileModule(transpiler.transformSync(harness), { filename: 'checks.svelte.js', generate: 'client' }).js.code))
})

test('diff annotation updates preserve reply roots across other threads and file recycling', async () => {
  // The leaf editor fixture owns local state, like DiffThreadComment. The production
  // controller and Svelte mount/unmount run unchanged; no host or editor services load.
  const fixture = compile(`<script>
    let { thread, collapsed, onSetCollapsed } = $props();
    let reply = $state('');
  </script>
  <textarea aria-label="Reply" bind:value={reply}></textarea>
  <button onclick={() => onSetCollapsed(thread.id, !collapsed)}>Toggle</button>
  <span>{thread.id}:{collapsed}</span>`, { filename: 'editor.svelte', generate: 'client' }).js.code
  const fixturePath = join(directory, 'editor.mjs')
  writeFileSync(fixturePath, executable(fixture))
  const controllerSource = readFileSync(new URL('packages/workspace-ui/src/components/diff/lib/diff-annotations.svelte.ts', root), 'utf8')
  const controller = executable(compileModule(transpiler.transformSync(controllerSource), {
    filename: 'diff-annotations.svelte.js', generate: 'client',
  }).js.code).replaceAll(/(['"])\.\.\/Diff(?:Inline|Thread)Comment\.svelte\1/g, JSON.stringify(fixturePath))
  const controllerPath = join(directory, 'annotations.mjs')
  writeFileSync(controllerPath, controller)
  const jsdomPath = new URL('node_modules/jsdom/lib/api.js', root).href
  await run('annotations-test', `
    import assert from 'node:assert/strict';
    import { JSDOM } from ${JSON.stringify(jsdomPath)};
    const dom = new JSDOM('<!doctype html><body></body>');
    for (const key of ['window', 'document', 'Node', 'Element', 'HTMLElement', 'Text', 'Comment', 'Event', 'CustomEvent']) {
      globalThis[key] = dom.window[key];
    }
    const { flushSync } = await import(${JSON.stringify(client)});
    const { DiffAnnotations } = await import(${JSON.stringify(controllerPath)});
    const threads = [
      { id: 'A', filePath: 'a.ts', line: 1, side: 'RIGHT', isResolved: false, comments: [] },
      { id: 'B', filePath: 'b.ts', line: 2, side: 'RIGHT', isResolved: true, comments: [] }
    ];
    const files = new Map(['a.ts', 'b.ts', 'empty.ts'].map(id => [id, { id, type: 'diff', annotations: [] }]));
    const updates = [];
    const view = { getItem: id => files.get(id), updateItem(item) { updates.push(item.id); } };
    let layoutChanges = 0;
    const annotations = new DiffAnnotations(new Map(), () => ({}), () => layoutChanges++);
    const draft = { filePath: null, range: null, editingCommentId: null };
    const sync = () => annotations.sync(view, [...files.keys()], [], threads, draft);
    await sync();
    assert.deepEqual(updates, ['a.ts', 'b.ts']);
    const metadata = id => files.get(id).annotations[0].metadata;
    const a = annotations.render(metadata('a.ts'));
    const b = annotations.render(metadata('b.ts'));
    document.body.append(a, b); flushSync();
    const input = a.querySelector('textarea');
    input.value = 'Keep this unsent reply';
    input.dispatchEvent(new Event('input', { bubbles: true })); flushSync();
    updates.length = 0;
    b.querySelector('button').click(); flushSync();
    assert.equal(layoutChanges, 1);
    await sync(); flushSync();
    assert.deepEqual(updates, ['b.ts']);
    assert.equal(annotations.render(metadata('a.ts')), a);
    assert.equal(input.value, 'Keep this unsent reply');
    assert.equal(b.querySelector('span').textContent, 'B:false');
    // A library recycle may remove the target; requesting it again must retain state.
    a.remove();
    document.body.append(annotations.render(metadata('a.ts'))); flushSync();
    assert.equal(a.querySelector('textarea'), input);
    assert.equal(input.value, 'Keep this unsent reply');
    updates.length = 0;
    await sync(); assert.deepEqual(updates, []);
    // A draft affects its own file and then removes the old annotation on cancel.
    draft.filePath = 'empty.ts';
    draft.range = { startLine: 1, endLine: 3, side: 'old' };
    await sync();
    assert.deepEqual(updates, ['empty.ts']);
    assert.equal(files.get('empty.ts').annotations[0].side, 'deletions');
    draft.filePath = null; draft.range = null; updates.length = 0;
    await sync();
    assert.deepEqual(updates, ['empty.ts']);
    assert.equal(files.get('empty.ts').annotations.length, 0);
    // Updating a second thread in A's file must also retain A's local state.
    threads[1] = { ...threads[1], filePath: 'a.ts' };
    await sync(); updates.length = 0;
    b.querySelector('button').click(); flushSync();
    await sync();
    assert.deepEqual(updates, ['a.ts']);
    assert.equal(annotations.render(metadata('a.ts')), a);
    assert.equal(a.querySelector('textarea'), input);
    assert.equal(input.value, 'Keep this unsent reply');
    // A structural refresh restores annotations but keeps reply components.
    annotations.resetFiles();
    await sync();
    assert.equal(annotations.render(metadata('a.ts')), a);
    assert.equal(input.value, 'Keep this unsent reply');
    // Removed threads and the whole stream release their roots.
    threads.splice(0, 1);
    await sync(); flushSync();
    assert.equal(a.querySelector('textarea'), null);
    const pending = sync();
    const updatesBeforeDestroy = updates.length;
    annotations.destroy(); await pending; flushSync();
    assert.equal(updates.length, updatesBeforeDestroy);
    assert.equal(b.querySelector('textarea'), null);
    dom.window.close();
  `)
})

test('revealing a conversation clears unread across its tabs without selecting it again', async () => {
  const source = readFileSync(new URL('packages/workspace-ui/src/contexts/workspace/workspace.context.svelte.ts', root), 'utf8')
  const ast = ts.createSourceFile('workspace.ts', source, ts.ScriptTarget.Latest, true)
  const workspace = ast.statements.find((node): node is ts.ClassDeclaration => ts.isClassDeclaration(node) && node.name?.text === 'WorkspaceContext')!
  const selected = ['trackVisibleConversations', 'isSessionVisible', 'showsConversation']
  const methods = workspace.members.filter((node) => node.name && selected.includes(node.name.getText(ast)))
  expect(methods).toHaveLength(selected.length)
  const reactivityClient = new URL('node_modules/svelte/src/reactivity/index-client.js', root).href
  const harness = `
    import assert from 'node:assert/strict';
    import { flushSync } from 'svelte';
    import { SvelteSet } from ${JSON.stringify(reactivityClient)};
    class Workspace {
      shell = $state({ visible: false, hasCompanionPanes: false });
      tabs = $state({ first: { sessionId: 'one', hasUnread: true }, duplicate: { sessionId: 'one', hasUnread: true }, second: { sessionId: 'two', hasUnread: true } });
      tabOrder = $state(['first', 'duplicate', 'second']);
      activeTabId = $state('first');
      router = $state({ destination: { name: 'chat' }, companionPane: null, chatSessionIn(id) { return id; } });
      published = [];
      metadata = {
        heldUnreadSessionIds: new SvelteSet(),
        publishSessionViewed: (sessionId) => {
          this.metadata.heldUnreadSessionIds.delete(sessionId);
          this.published.push(sessionId);
        },
      };
      ${methods.map(node => node.getText(ast)).join('\n')}
    }
    const workspace = new Workspace();
    const destroy = $effect.root(() => workspace.trackVisibleConversations());
    flushSync();
    assert.equal(workspace.tabs.first.hasUnread, true);
    workspace.shell.visible = true; flushSync();
    assert.equal(workspace.tabs.first.hasUnread, false);
    assert.equal(workspace.tabs.duplicate.hasUnread, false);
    assert.equal(workspace.tabs.second.hasUnread, true);
    workspace.router.destination = { name: 'tasks' };
    workspace.tabs.first.hasUnread = true; flushSync();
    assert.equal(workspace.tabs.first.hasUnread, true);
    workspace.router.destination = { name: 'chat' }; flushSync();
    assert.equal(workspace.tabs.first.hasUnread, false);
    workspace.router.companionPane = { id: 'two' }; flushSync();
    assert.equal(workspace.tabs.second.hasUnread, true);
    workspace.shell.hasCompanionPanes = true; flushSync();
    assert.equal(workspace.tabs.second.hasUnread, false);

    // Mark Unread on the open conversation stays, and the host is not told it
    // was read, until the reader leaves and comes back.
    workspace.published.length = 0;
    workspace.metadata.heldUnreadSessionIds.add('one');
    workspace.tabs.first.hasUnread = true; flushSync();
    assert.equal(workspace.tabs.first.hasUnread, true);
    assert.deepEqual(workspace.published, []);
    workspace.router.destination = { name: 'tasks' }; flushSync();
    assert.equal(workspace.metadata.heldUnreadSessionIds.has('one'), false);
    workspace.router.destination = { name: 'chat' }; flushSync();
    assert.equal(workspace.tabs.first.hasUnread, false);
    assert.deepEqual(workspace.published, ['one']);

    // New activity reads a held session through the same publish.
    workspace.metadata.heldUnreadSessionIds.add('one');
    workspace.tabs.first.hasUnread = true; flushSync();
    workspace.metadata.publishSessionViewed('one');
    workspace.tabs.first.hasUnread = true; flushSync();
    assert.equal(workspace.tabs.first.hasUnread, false);

    // A hold for a session with no tab on screen does not stay behind.
    workspace.metadata.heldUnreadSessionIds.add('closed'); flushSync();
    assert.equal(workspace.metadata.heldUnreadSessionIds.size, 0);
    destroy();
  `
  await run('unread-visibility', executable(compileModule(transpiler.transformSync(harness), { filename: 'unread.svelte.js', generate: 'client' }).js.code))
})

test('opening a tab marked unread reads it on the host, also when it is already open', async () => {
  // WHY: selectTab clears the flag before the visibility effect runs, so
  // nothing else tells the host. It would stay unread on every other device,
  // and a hold on the open session would outlive the reader's return to it.
  const source = readFileSync(new URL('packages/workspace-ui/src/contexts/workspace/workspace.context.svelte.ts', root), 'utf8')
  const ast = ts.createSourceFile('workspace.ts', source, ts.ScriptTarget.Latest, true)
  const workspace = ast.statements.find((node): node is ts.ClassDeclaration => ts.isClassDeclaration(node) && node.name?.text === 'WorkspaceContext')!
  const selectTab = workspace.members.find((node) => node.name?.getText(ast) === 'selectTab')!
  const harness = `
    import assert from 'node:assert/strict';
    const track = () => {};
    class Workspace {
      tabs = { open: { sessionId: 'open-session', hasUnread: true }, other: { sessionId: 'other-session', hasUnread: true }, read: { sessionId: 'read-session', hasUnread: false } };
      activeTabId = 'open';
      showsConversation = true;
      published = [];
      router = { companionPane: null };
      settings = {};
      metadata = { publishSessionViewed: (sessionId) => this.published.push(sessionId) };
      sessionFor() { return undefined; }
      setActiveTab(tabId) { this.activeTabId = tabId; this.tabs[tabId].hasUnread = false; }
      revealConversation() {}
      bootstrap = { prioritizeTabHydration() {} };
      ${selectTab.getText(ast)}
    }
    const workspace = new Workspace();
    workspace.selectTab('open');
    assert.deepEqual(workspace.published, ['open-session']);
    assert.equal(workspace.tabs.open.hasUnread, false);
    workspace.selectTab('other');
    assert.deepEqual(workspace.published, ['open-session', 'other-session']);
    workspace.selectTab('read');
    workspace.selectTab('read');
    assert.deepEqual(workspace.published, ['open-session', 'other-session']);
  `
  await run('unread-select', executable(transpiler.transformSync(harness)))
})

test('branch review guides are probed once per host and branch, not on every working-tree move or remount', async () => {
  const source = readFileSync(new URL('packages/workspace-ui/src/components/review/lib/branch-guide-tracker.svelte.ts', root), 'utf8')
  const body = source.slice(source.indexOf('/** Sources whose branch guide is on screen'))
  const reactivity = new URL('node_modules/svelte/src/reactivity/index-client.js', root).href
  const harness = `
    import assert from 'node:assert/strict';
    import { flushSync, untrack } from 'svelte';
    import { SvelteMap } from ${JSON.stringify(reactivity)};
    const loads = [];
    const reviewGuideStore = { async load(api, serverId, ctx, identity, scope) { loads.push([ctx.sourceId, identity.key, scope]); } };
    const branchGuideIdentity = (environment) => environment.repoRoot && environment.branch
      ? { repoRoot: environment.repoRoot, key: environment.branch + '__reviews', headSha: environment.status?.headSha } : null;
    ${body}
    const environments = $state({
      main: { cwd: '/repo', checkout: null, repoRoot: '/repo', branch: 'main', status: { headSha: 'h1', uncommittedChanges: { files: [], fileCount: 0 } } },
      draft: { cwd: '~', checkout: null, repoRoot: null, branch: null, status: null },
    });
    const runs = { first: 'main', companion: 'main', 'draft-1': 'draft' };
    const workspace = {
      runFor(sourceId) { return runs[sourceId]; },
      apiFor() { return {}; },
      serverIdFor() { return 'host'; },
      ctxForEnvironment(cwd, checkout, sourceId) { return { sourceId }; },
    };
    const environmentStore = { environmentFor(run) { return environments[run]; } };
    const destroy = $effect.root(() => trackBranchReviewGuides(workspace, environmentStore));
    flushSync();
    assert.deepEqual(loads, [], 'nothing probes until a Git section shows a source');
    const releaseFirst = showBranchReviewGuide('first');
    const releaseDraft = showBranchReviewGuide('draft-1');
    flushSync();
    assert.deepEqual(loads, [['first', 'main__reviews', 'branch']], 'a shown source probes once; a draft with no checkout is skipped');
    environments.main.status.uncommittedChanges.files.push({ path: 'a.ts' });
    environments.main.status.uncommittedChanges.fileCount = 1; flushSync();
    environments.main.status.headSha = 'h2'; flushSync();
    assert.equal(loads.length, 1, 'a working-tree move or a commit is not a reason to re-probe: staleness is checked when the guide opens');
    environments.main.branch = 'feature'; flushSync();
    assert.deepEqual(loads.at(-1), ['first', 'feature__reviews', 'branch'], 'a different branch is a different guide');
    const releaseCompanion = showBranchReviewGuide('companion'); flushSync();
    assert.equal(loads.length, 2, 'a second section on the same host and branch reads the guide the store holds');
    releaseCompanion(); releaseFirst(); flushSync();
    showBranchReviewGuide('first'); flushSync();
    assert.equal(loads.length, 2, 'a section that mounts again does not probe again: the store holds the answer and reads it again after a reconnect');
    releaseDraft(); flushSync();
    destroy();
  `
  await run('branch-guide-tracker', executable(compileModule(transpiler.transformSync(harness), { filename: 'branch-guide-tracker.svelte.js', generate: 'client' }).js.code))
})

test('artifact readiness resets for new content and explicit reloads', async () => {
  const source = readFileSync(new URL('packages/workspace-ui/src/components/artifact/SandboxFrame.svelte', root), 'utf8')
  const script = source.slice(source.indexOf('>') + 1, source.indexOf('</script>'))
  const ast = ts.createSourceFile('SandboxFrame.ts', script, ts.ScriptTarget.Latest, true)
  const readiness = ast.statements.filter((statement) => ts.isVariableStatement(statement) &&
    statement.declarationList.declarations.some((declaration) => ['frameResult', 'frameSettled'].includes(declaration.name.getText(ast))))
    .map((statement) => statement.getText(ast)).join('\n')
  if (!readiness) throw new Error('Missing artifact readiness state')
  const harness = `
    import assert from 'node:assert/strict';
    let srcdoc = $state('first document');
    let reloadKey = $state(0);
    ${readiness}
    assert.equal(frameSettled, false);
    frameResult = { srcdoc, reloadKey, failed: false };
    assert.equal(frameSettled, true);
    srcdoc = 'second document';
    assert.equal(frameSettled, false);
    frameResult = { srcdoc, reloadKey, failed: false };
    assert.equal(frameSettled, true);
    reloadKey += 1;
    assert.equal(frameSettled, false);
    frameResult = { srcdoc, reloadKey, failed: true };
    assert.equal(frameSettled, true, 'failure ends loading so the error can be shown');
  `
  await run('artifact-readiness', executable(compileModule(transpiler.transformSync(harness), {
    filename: 'artifact-readiness.svelte.js', generate: 'client',
  }).js.code))
})

test('notification history follows pane visibility, not changes in the store it reads', async () => {
  const source = readFileSync(new URL('packages/workspace-ui/src/components/notifications/NotificationsPage.svelte', root), 'utf8')
  const script = source.slice(source.indexOf('>') + 1, source.indexOf('</script>'))
  const ast = ts.createSourceFile('NotificationsPage.ts', script, ts.ScriptTarget.Latest, true)
  const effect = ast.statements.find((statement) => ts.isExpressionStatement(statement)
    && statement.getText(ast).startsWith('$effect(') && statement.getText(ast).includes('store.showHistory()'))
  if (!effect) throw new Error('Missing notification history page lifetime')
  const harness = `
    import assert from 'node:assert/strict';
    import { flushSync, untrack } from 'svelte';
    let surfaceVisible = $state(true);
    let unread = $state(1);
    let opened = 0;
    let closed = 0;
    const store = { showHistory() {
      void unread;
      opened++;
      return () => { closed++ };
    } };
    const destroy = $effect.root(() => { ${effect.getText(ast)} });
    flushSync();
    assert.equal(opened, 1);
    unread = 2; flushSync();
    assert.equal(opened, 1);
    assert.equal(closed, 0);
    surfaceVisible = false; flushSync();
    assert.equal(closed, 1);
    unread = 3; flushSync();
    assert.equal(opened, 1);
    surfaceVisible = true; flushSync();
    assert.equal(opened, 2);
    destroy();
    assert.equal(closed, 2);
  `
  await run('notification-lifetime', executable(compileModule(transpiler.transformSync(harness), {
    filename: 'notification-lifetime.svelte.js', generate: 'client',
  }).js.code))
})
