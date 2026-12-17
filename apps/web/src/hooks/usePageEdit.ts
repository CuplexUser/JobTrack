/**
 * Editing a record on its own page: every field at once, the cover letter included, and one
 * Save for all of it.
 *
 * Shared by the opening and the application pages so the two behave alike. The page renders
 * the fields inside a `Form` and says how to store them; this keeps what was there when
 * editing began, knows whether anything changed, and sends only that, so a field Claude
 * rewrote over MCP in the meantime is not put back to its old value.
 */

import { useEffect, useState } from 'react';
import { App as AntApp, Form, type FormInstance } from 'antd';
import { useTranslation } from 'react-i18next';
import type { CoverLetterTarget } from '@jobtrack/shared';
import { useCoverLetter, useSaveCoverLetter } from '../api/hooks.js';
import { ApiError } from '../api/client.js';
import { sameValue, useReportUnsaved } from '../components/UnsavedChanges.js';

/** Where the cursor goes when editing starts from one card rather than from the page. */
export interface EditFocus {
  /** The id of an element with the text box in it. */
  id: string;
  /** Long texts are best opened at their start, notes where the next line goes. */
  caret?: 'start' | 'end';
}

interface PageEditOptions<Values, Payload> {
  form: FormInstance<Values>;
  /** The form's values as the API takes them. */
  toPayload: (values: Values) => Payload;
  /** Store the fields that changed. Not called when only the letter did. */
  send: (changes: Partial<Payload>, before: Payload) => Promise<void>;
  letterType: CoverLetterTarget;
  letterId: string | undefined;
  savedMessage: string;
}

/** The fields of `after` that differ from `before`. */
export function changedFields<Payload extends object>(before: Payload, after: Payload): Partial<Payload> {
  return Object.fromEntries(
    Object.entries(after).filter(([key, value]) => !sameValue(value, before[key as keyof Payload])),
  ) as Partial<Payload>;
}

/** Show each server-side problem under the field it is about. */
export function showFieldErrors<Values>(form: FormInstance<Values>, error: ApiError): void {
  form.setFields(
    error.fieldErrors.map((issue) => ({
      // The server names a path like "salaryMin"; Form types this as a tuple union, which a
      // runtime-derived string array cannot satisfy statically.
      name: issue.path.split('.') as never,
      errors: [issue.message],
    })),
  );
}

export function usePageEdit<Values extends object, Payload extends object>({
  form,
  toPayload,
  send,
  letterType,
  letterId,
  savedMessage,
}: PageEditOptions<Values, Payload>) {
  const { t } = useTranslation();
  const { t: tLetter } = useTranslation('openings');
  const { message } = AntApp.useApp();
  const { data: letter, isLoading: letterLoading } = useCoverLetter(letterType, letterId);
  const saveLetter = useSaveCoverLetter();

  /** What was stored when editing began; null while the page is only being read. */
  const [baseline, setBaseline] = useState<{ fields: Payload; letter: string } | null>(null);
  const [letterDraft, setLetterDraft] = useState('');
  const [focus, setFocus] = useState<EditFocus | null>(null);
  const [saving, setSaving] = useState(false);

  const editing = baseline !== null;
  const watched = Form.useWatch((values: Values) => values, { form, preserve: true });
  const letterChanged = editing && letterDraft.trim() !== baseline.letter.trim();
  const dirty =
    editing &&
    (letterChanged ||
      (watched !== undefined && Object.keys(changedFields(baseline.fields, toPayload(watched))).length > 0));
  useReportUnsaved(dirty);

  useEffect(() => {
    if (!editing || !focus) return;
    const box = document.getElementById(focus.id)?.querySelector('textarea');
    box?.focus();
    if (focus.caret === 'end') box?.setSelectionRange(box.value.length, box.value.length);
  }, [editing, focus]);

  function start(values: Values, from: EditFocus | null = null): void {
    if (letterLoading) return;
    // Setting values merges into what an earlier edit left behind, so that goes first.
    form.resetFields();
    form.setFieldsValue(values as Parameters<typeof form.setFieldsValue>[0]);
    setLetterDraft(letter?.body ?? '');
    setFocus(from);
    setBaseline({ fields: toPayload(values), letter: letter?.body ?? '' });
  }

  async function save(): Promise<void> {
    // Enter in a field submits too, even while an earlier save is still running.
    if (!baseline || !letterId || saving) return;
    if (letterChanged && letterDraft.trim() === '') {
      message.warning(tLetter('coverLetter.emptyError'));
      return;
    }
    const fields = toPayload(form.getFieldsValue(true) as Values);
    const changes = changedFields(baseline.fields, fields);
    setSaving(true);
    try {
      if (Object.keys(changes).length > 0) {
        await send(changes, baseline.fields);
        // Should the letter fail below, saving again only has the letter left to send.
        setBaseline({ ...baseline, fields });
      }
      if (letterChanged) await saveLetter.mutateAsync({ targetType: letterType, id: letterId, body: letterDraft });
      setBaseline(null);
      message.success(savedMessage);
    } catch (error) {
      if (error instanceof ApiError && error.fieldErrors.length > 0) {
        showFieldErrors(form, error);
        message.error(t('pageEdit.checkFields'));
      } else {
        message.error(error instanceof Error ? error.message : t('pageEdit.saveError'));
      }
    } finally {
      setSaving(false);
    }
  }

  return {
    editing,
    dirty,
    saving,
    /** False until the letter is in: starting without it would edit it from blank. */
    ready: letterId !== undefined && !letterLoading,
    start,
    cancel: () => setBaseline(null),
    save,
    letterDraft: editing ? letterDraft : null,
    setLetterDraft,
  };
}

export type PageEdit = Pick<ReturnType<typeof usePageEdit>, 'editing' | 'dirty' | 'saving' | 'cancel'>;
