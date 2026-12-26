import type { ComponentType } from "react";
import {
  AudioLines,
  Captions,
  FileCode,
  FileJson,
  FileText,
  Subtitles,
} from "lucide-react";

import type { AttachmentPreviewKind } from "./attachmentPreviews";

export const ATTACHMENT_PREVIEW_ICONS: Record<
  AttachmentPreviewKind,
  ComponentType<{ className?: string }>
> = {
  audio: AudioLines,
  md: FileCode,
  txt: FileText,
  srt: Subtitles,
  ass: Captions,
  json: FileJson,
};
