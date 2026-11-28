# Chat composer

## Rich text

Paste or drop linked text into the chat composer to keep the link label and
destination as a Markdown link. This works for HTTP, HTTPS, and email links
when the source supplies both HTML and matching plain text. The plain text
supplies the spacing and line breaks.

Use **Paste as Text** to insert the original text. Text copied from an HTML
code sample stays literal. Text pasted into Markdown code also stays literal.
Solus reference chips and media use the existing clipboard rules.

On mobile, rich text needs a native paste or drop that supplies both formats
in one item. Some keyboards and apps supply only plain text.

On desktop and web, drag a draft from the session sidebar into the composer
to insert a session chip. Click the chip to open the draft. When you send a
message with the chip, the agent gets the draft text if the draft is still
unsent. After the draft starts, the chip points to its conversation.

## Attachments

On desktop and web, open an image in your draft and select **Draw on image**.
Draw, erase, or undo marks. Select **Done** to save the edited PNG to the
draft. Press Escape or select **Cancel drawing** to keep the original. If the
edit cannot be saved, the original stays in the draft and you can try again.

In the desktop composer, select **Add → Attach folder…** when the session
runs on this machine. The attachment shares the folder path with the agent.
The folder and its files stay on disk. Remove the folder chip to omit the
path. Remote sessions and clients without a shared filesystem use **Attach
files** to upload individual files.
