# Pull request artifacts

GitHub shows artifacts on a pull request: Markdown or HTML pages that give a reviewer evidence of the change. Solus publishes the evidence that an agent makes, and reads the artifacts of every author. GitHub put the feature into public preview on 2026-12-15.

## Vocabulary

- **artifact** — in this plan, a pull request artifact on GitHub. A Solus HTML work is a *work artifact*.
- **format** — `markdown` or `html`. GitHub calls them the types `generic` and `embedded_html`.
- **name** — the stable identity of an artifact for one GitHub account on one pull request. To publish a name again adds a version.
- **describes the head** — the commit ID of the newest version is the head commit of the pull request. An artifact that does not describe the head is *outdated*. An artifact with no commit ID is neither.

## Decisions

1. **GitHub only.** The feature uses GitHub's artifacts and has no Solus store behind it. The four methods on `ReviewProvider` are optional, and a code host without them answers "This code host has no pull request artifacts."
2. **GitHub is the one record.** Solus keeps no table of what it published. The name, the `creator`, and the `commit_oid` on GitHub give the state on every host and client.
3. **Each version names its commit.** A publish sends `commit_oid`: the head commit, or the commit the caller names. Solus reads with `commit_oid=all` and compares each commit ID with the head, because the default list of GitHub omits the outdated artifacts.
4. **An agent deletes only its own artifacts.** The delete tool takes a name. GitHub resolves a name only among the artifacts of the calling account.
5. **A publish is a write to an external service.** The publish and delete tools need approval and the `host.git.write` permission. They are not available to an outside app.
6. **The body of an artifact is data.** The read tool tells the agent so. It replaces embedded files with their type and size, and returns a long body in parts.
7. **The review guide is a Markdown artifact.** Its text is Markdown already, GitHub renders it in its own theme, and a link to a file works. An HTML page would add a Markdown renderer and the limits of the preview for no gain.
8. **The agent decides what evidence helps.** The rules are text in the `writing-pr` skill and in the repository instructions. There is no configuration of evidence kinds.
9. **A client reads a body only when the person opens the artifact.** `prListArtifacts` returns no bodies, because a body can be 3 MB. `prReadArtifact` returns the newest body of one artifact.
10. **Solus shows an HTML artifact with no network access.** The body comes from another author. Desktop and web show it in the isolated sandbox frame, and mobile in the web view with a policy that permits no network source: the same limits as on github.com.
11. **A person publishes from the work.** The action "Publish to pull request" is on the work. Its targets are the pull requests that are linked to the sessions of the work, because the mobile app has no list of works but each client knows the pull requests of a session. The host of the work reads the work and publishes it for the head commit.
12. **A person deletes only their own artifact, after a confirmation.** `isMine` on each artifact compares the author with the GitHub account of the host.

## What GitHub gives

Read on 2026-12-15 from the REST reference, the `gh-pr-artifact` extension, and one live read.

- `GET`, `PUT`, `PATCH`, `DELETE` on `/repos/{owner}/{repo}/pulls/{pull_number}/artifacts[/{identifier}]`, with `X-GitHub-Api-Version: 2026-03-10`. A token with the classic `repo` scope reads the list.
- `GET` of one artifact takes its number only. `PUT` takes a name only, and refuses a name of digits only.
- The body is one JSON string, and GitHub returns it unchanged: an HTML comment and a `<meta>` element stay in it. The reference gives no size limit. In a test, a request larger than about 3 MiB got a 503 response ("Artifact storage is temporarily unavailable"), but GitHub kept the version. For that reason Solus refuses a body larger than 3,000,000 bytes before the request.
- A merged pull request accepts artifacts. A delete by name removes every version; a second delete answers 404.
- An image or a video of a Markdown artifact is a file at `uploads.github.com/user-attachments/assets`: the endpoint of `asset-upload.ts`. Limits: 10 MB for an image, 100 MB for a video.
- There is no webhook event and no "outdated" field.
- A person sees artifacts on github.com only after they enable the feature preview.
- Not documented: the sandbox of an HTML artifact, the token permission of a GitHub App, and GitHub Enterprise Server.

## Parts

| Part | Where | State |
|---|---|---|
| GitHub requests | `providers/github/pull-request-artifacts.ts`, four optional methods on `ReviewProvider` | Done |
| Agent tools | `agents/tools/pull-request-artifact-tools.ts`: `pull_request_artifact_list`, `_read`, `_publish`, `_delete` | Done |
| Skill | `writing-pr`, section "Pull request artifacts". The Make pull request button reads only "Body rules". | Done |
| Review guide | `review/guide-artifact.ts` and the tool `pull_request_guide_publish`: the stored guide as the Markdown artifact "Review guide", for the commit that the guide describes | Done |
| Work | `workId` on `pull_request_artifact_publish`: a work artifact goes up as its page with the Solus theme for light and dark (`publishedArtifactDocument`), a document as its Markdown. The scripts of the page are not changed; the script starter makes them run on GitHub (see The HTML preview). | Done |
| Capture | A browser or device capture to a Markdown artifact | Open |
| Host methods | `prListArtifacts`, `prReadArtifact`, `prPublishWorkArtifact`, `prDeleteArtifact` in `transport/handlers/pr-artifact-handlers.ts`; types and the name rule in `contracts/src/pr-artifacts.ts` | Done |
| Clients | The Artifacts tab of the pull request view (`pr-review/artifacts/` on desktop and web) and "Publish to pull request" on a work (`work/PublishToPullRequestDialog.svelte`), and the same two on mobile. Review mode has no Artifacts tab. | Done, not looked at in a running app |
| Policy and refresh | `pullRequestArtifacts.publish` in `ProjectConfig`; `PrWatcher` names the outdated artifacts on a new head commit | Open |
| CI | Publish the Linux verification captures | Open |

## The HTML preview

Tested on 2026-12-15 with a page that writes its own results, and compared with GitHub's sample "Visual Diff" artifact.

| In the page | Result |
|---|---|
| Inline CSS, inline SVG, `<details>`, an embedded image | Work |
| A `<script>` element in the page | Does not run |
| A `<script>` element that a handler makes | Runs |
| A handler on an element after an action: `oninput`, `ontoggle` | Runs |
| `onload` and `onerror` of an `<img>` | Run when the page loads |
| `onload` of `<body>` and of `<svg>` | Do not run |
| A script, a stylesheet, an image, or a font from the network, and `fetch` | Blocked |
| `eval` and `new Function` | Blocked |
| `localStorage` | Not available |
| Audio and video | Blocked, also when embedded |

GitHub shows the page in a frame of `viewscreen.githubusercontent.com` with no origin and this policy:

```text
default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:;
connect-src 'none'; media-src 'none'; frame-src 'none'; child-src 'none'; worker-src 'none'; object-src 'none';
manifest-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'self' https://github.com https://*.github.com
```

The policy permits an inline script. The script elements of the page do not run all the same: the results agree with a page that is put into the frame as text. Thus Solus adds the script starter (`withScriptStarter`) to each HTML artifact that has a script: an `<img onload>` handler that makes each `<script>` element again, in order, and then sends `DOMContentLoaded` and `load`. A mark (`window.solusScriptsRan`) stops it where the scripts ran by themselves. On 2026-12-15 a trial chart with scripts drew and received the two events on GitHub.

Solus does not download network resources into the page. The publish tool lists the network addresses that the page names (`blockedResources`), and the agent puts them in the page. The rule for a work is already that it bundles its dependencies and loads nothing from a CDN.

GitHub's sample has no `<script>` element. Its controls are `onclick` and `oninput` handlers that change a CSS variable.

Not tested: `onclick` (the sample uses it), `fetch`, `localStorage`, and a link that leaves the page.
