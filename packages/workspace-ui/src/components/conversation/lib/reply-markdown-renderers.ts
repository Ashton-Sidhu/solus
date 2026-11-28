import type { RendererComponent, Renderers } from "@humanspeak/svelte-markdown";
import CodeSpan from "../../ui/CodeSpan.svelte";
import AssistantAlert from "../AssistantAlert.svelte";
import FencedBlock from "../FencedBlock.svelte";
import FileChipGroup from "../FileChipGroup.svelte";
import FootnoteRef from "../FootnoteRef.svelte";
import FootnoteSection from "../FootnoteSection.svelte";
import HtmlBlock from "../HtmlBlock.svelte";
import MarkdownBlockquote from "../MarkdownBlockquote.svelte";
import MarkdownLink from "../MarkdownLink.svelte";
import MarkdownList from "../MarkdownList.svelte";
import ReplyImage from "../ReplyImage.svelte";
import TranscriptTable from "../TranscriptTable.svelte";
import { ALERT_TOKEN, FILE_CHIP_GROUP_TOKEN, FOOTNOTE_REF_TOKEN, FOOTNOTE_SECTION_TOKEN } from "./markdown-extensions";
import { RAW_HTML_TOKEN } from "./raw-html";

type SolusToken =
  | typeof RAW_HTML_TOKEN
  | typeof ALERT_TOKEN
  | typeof FOOTNOTE_REF_TOKEN
  | typeof FOOTNOTE_SECTION_TOKEN
  | typeof FILE_CHIP_GROUP_TOKEN;

/** How an agent's reply renders each markdown token. A Markdown fence that
 *  the reader previews renders with the same map, so the preview reads as
 *  the reply would. */
export const replyMarkdownRenderers: Partial<Renderers> & { [token in SolusToken]: RendererComponent } = {
  code: FencedBlock,
  codespan: CodeSpan,
  image: ReplyImage,
  link: MarkdownLink,
  table: TranscriptTable,
  list: MarkdownList,
  blockquote: MarkdownBlockquote,
  [RAW_HTML_TOKEN]: HtmlBlock,
  [ALERT_TOKEN]: AssistantAlert,
  [FOOTNOTE_REF_TOKEN]: FootnoteRef,
  [FOOTNOTE_SECTION_TOKEN]: FootnoteSection,
  [FILE_CHIP_GROUP_TOKEN]: FileChipGroup,
};
