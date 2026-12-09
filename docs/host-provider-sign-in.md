# Sign in to a provider after you add a machine

An agent can add a machine for you with `solus_host_add`. You choose the machine on
the **Add machine** card, and Solus pairs it. Often you add the machine to run
work there with one provider, for example "run the tests on my Build Mac with
Antigravity". That provider must be signed in on the new machine.

## What you see

1. You add the machine on the **Add machine** card.
2. The agent passes the provider that the work needs (`provider` on
   `solus_host_add`). The session host reads the new machine's providers.
   - The provider is signed in there: the work continues at once.
   - The provider is not signed in there: the conversation shows the
     **Sign in** card, "Sign in to Google Antigravity on Build Mac".
3. You sign in. The account stays on the new machine, never on the device that
   you sign in from. This is also true for a cloud machine: Solus Cloud does not
   keep the login and does not copy it to another machine
   (`plans/provider-terms-compliance.md`).
4. The new machine reports the sign-in. The session host closes the card on
   every client, and the agent continues the work. You do not type the request
   again.

The agent also learns which providers are ready on the new machine, whether or
not it asked for one.

## The Sign in card

| Action | Desktop and web | Phone |
| --- | --- | --- |
| **Sign in** | Opens the machine's page in Connections, on the **AI providers** tab, and starts the sign-in there. Each provider shows with its own icon. | Signs in from the card: the phone's browser opens the provider's page, and you paste the code here if the provider asks for one. |
| **Manage host** | Opens the machine's page in Connections, on **Overview**. | Opens the machine's page in Settings. |
| **Not now** | The agent does not use that provider on the machine, and asks you what to do. | The same. |

Sending a message while the card is open is the same as **Not now**.

## Codex sign-in

Select **Sign in with ChatGPT**. On the same machine, Solus opens the ChatGPT
sign-in page and Codex receives the browser callback. If the callback fails,
choose **Use a device code** in provider settings. On a phone or a remote
connection, Solus shows a one-time code. Enter it on the OpenAI page. Device-code
sign-in must be enabled for your ChatGPT account or workspace.

The selected host runs the Codex App Server for this seat or provider instance.
Codex stores the login there and tells Solus when sign-in finishes.

## Claude Code sign-in

Solus runs the machine's own `claude auth login`.

- **Client on the same machine.** The desktop app or a browser on the host
  sends `browserOnHost`. The client then opens the link that finishes on the
  machine's localhost callback. You approve in the browser, and Solus finishes
  on its own. You do not paste a code. If the CLI gives no such link, the
  normal code flow is used.
- **Client on another device.** You open the link and paste the code back,
  as before.
- **Email.** When the CLI supports `--email`, Solus fills in your account
  email, or the email of the login on the machine.
- **End date.** Solus reads `claude auth status --json`. Settings and the
  machine's providers show "Connected until" the end date. When 10 days or
  less remain, they show **Sign in again**.
- **Token.** "Paste a token" is only on a machine that you operate. A cloud
  machine that Solus operates refuses a Claude token
  (`plans/provider-terms-compliance.md`).

The phone does not show the end date yet.

## Back to the conversation

On desktop and web, the conversation comes back by itself. When the card
closes and you are still on that machine's page, Solus shows the conversation
again and puts the cursor in its input. If you went to another page in the
meantime, Solus does not move you.

While the conversation waits, the machine's page shows a bar: "Integration
tests waits for Google Antigravity. It continues when you finish signing in."
Its **Back to the conversation** button returns at once.

## Rules

- Only the new machine says that a provider is signed in. A client's answer to
  the card can only skip it. The session host checks the machine each time the
  machine reports a seat change, and every few seconds.
- The card closes when the run stops. The agent then learns that the sign-in
  did not finish.
- No account name, code, or token goes in the transcript or in the agent's
  answer. The agent learns only `ready`, `needs-sign-in`, or `not-installed`
  for each provider.
