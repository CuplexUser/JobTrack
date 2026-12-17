/**
 * The fields of a job opening, as form inputs.
 *
 * Shared by the panel that saves a new opening and by the opening's own page, where the same
 * fields are edited in place. Each group is its own component because the page lays them out
 * in cards and the panel in one column; all of them belong inside a `Form<OpeningFormValues>`.
 */

import { useMemo } from 'react';
import { AutoComplete, Col, DatePicker, Form, Input, InputNumber, Row, Select, type FormInstance } from 'antd';
import { useTranslation } from 'react-i18next';
import dayjs, { type Dayjs } from 'dayjs';
import { WORK_MODES, WORK_MODE_LABELS, type JobOpeningView } from '@jobtrack/shared';
import { useCompanySuggestions } from '../api/hooks.js';
import type { ApiError } from '../api/client.js';

const MAX_TEXT = 20000;

export interface OpeningFormValues {
  companyName: string;
  jobTitle: string;
  savedOn: Dayjs;
  deadlineOn?: Dayjs | null;
  jobUrl?: string | null;
  location?: string | null;
  workMode: string;
  sourceName?: string | null;
  salaryMin?: number | null;
  salaryMax?: number | null;
  salaryCurrency?: string | null;
  description?: string | null;
  notes?: string | null;
}

export function toFormValues(opening: JobOpeningView): OpeningFormValues {
  return {
    companyName: opening.company.name,
    jobTitle: opening.jobTitle,
    savedOn: dayjs(opening.savedOn),
    deadlineOn: opening.deadlineOn ? dayjs(opening.deadlineOn) : null,
    jobUrl: opening.jobUrl,
    location: opening.location,
    workMode: opening.workMode,
    sourceName: opening.sourceName,
    salaryMin: opening.salaryMin,
    salaryMax: opening.salaryMax,
    salaryCurrency: opening.salaryCurrency,
    description: opening.description,
    notes: opening.notes,
  };
}

/** What the API takes. `savedOn` is left out: it is set once, when the opening is created. */
export function toPayload(values: OpeningFormValues) {
  const text = (value: string | null | undefined) => value?.trim() || null;
  return {
    companyName: (values.companyName ?? '').trim(),
    jobTitle: (values.jobTitle ?? '').trim(),
    jobUrl: text(values.jobUrl),
    location: text(values.location),
    workMode: values.workMode,
    sourceName: text(values.sourceName),
    salaryMin: values.salaryMin ?? null,
    salaryMax: values.salaryMax ?? null,
    salaryCurrency: text(values.salaryCurrency),
    description: text(values.description),
    notes: text(values.notes),
    deadlineOn: values.deadlineOn?.format('YYYY-MM-DD') ?? null,
  };
}

export type OpeningPayload = ReturnType<typeof toPayload>;

/** The fields of `after` that differ from `before`. */
export function changedFields(before: OpeningPayload, after: OpeningPayload): Partial<OpeningPayload> {
  return Object.fromEntries(
    Object.entries(after).filter(([key, value]) => value !== before[key as keyof OpeningPayload]),
  );
}

/** Show each server-side problem under the field it is about. */
export function showFieldErrors(form: FormInstance<OpeningFormValues>, error: ApiError): void {
  form.setFields(
    error.fieldErrors.map((issue) => ({
      name: issue.path.split('.') as unknown as keyof OpeningFormValues,
      errors: [issue.message],
    })),
  );
}

export function OpeningDetailsFields({ savedOnLocked = false }: { savedOnLocked?: boolean }) {
  const { t } = useTranslation('openings');
  const form = Form.useFormInstance<OpeningFormValues>();
  const companyName = Form.useWatch('companyName', form) ?? '';
  const { data: suggestions } = useCompanySuggestions(companyName);
  const companyOptions = useMemo(
    () => (suggestions?.companies ?? []).map((company) => ({ value: company.name })),
    [suggestions],
  );

  return (
    <>
      <Row gutter={16}>
        <Col span={12}>
          <Form.Item name="companyName" label={t('drawer.companyLabel')} rules={[{ required: true, whitespace: true, message: t('drawer.companyRequired') }]}>
            <AutoComplete options={companyOptions} placeholder={t('drawer.companyPlaceholder')} filterOption={false} allowClear />
          </Form.Item>
        </Col>
        <Col span={12}>
          <Form.Item name="jobTitle" label={t('drawer.jobTitleLabel')} rules={[{ required: true, whitespace: true, message: t('drawer.jobTitleRequired') }]}>
            <Input placeholder={t('drawer.jobTitlePlaceholder')} />
          </Form.Item>
        </Col>
      </Row>

      <Row gutter={16}>
        <Col span={8}>
          <Form.Item name="savedOn" label={t('drawer.savedOnLabel')} rules={[{ required: true, message: t('drawer.dateRequired') }]}>
            <DatePicker style={{ width: '100%' }} format="YYYY-MM-DD" disabled={savedOnLocked} />
          </Form.Item>
        </Col>
        <Col span={8}>
          <Form.Item name="deadlineOn" label={t('drawer.deadlineLabel')}>
            <DatePicker style={{ width: '100%' }} format="YYYY-MM-DD" />
          </Form.Item>
        </Col>
        <Col span={8}>
          <Form.Item name="workMode" label={t('drawer.workModeLabel')}>
            <Select options={WORK_MODES.map((m) => ({ value: m, label: WORK_MODE_LABELS[m] }))} />
          </Form.Item>
        </Col>
      </Row>

      <Form.Item name="location" label={t('drawer.locationLabel')}>
        <Input placeholder={t('drawer.locationPlaceholder')} />
      </Form.Item>

      <Row gutter={16}>
        <Col span={8}>
          <Form.Item name="salaryMin" label={t('drawer.salaryMinLabel')}>
            <InputNumber style={{ width: '100%' }} min={0} step={10000} />
          </Form.Item>
        </Col>
        <Col span={8}>
          <Form.Item name="salaryMax" label={t('drawer.salaryMaxLabel')}>
            <InputNumber style={{ width: '100%' }} min={0} step={10000} />
          </Form.Item>
        </Col>
        <Col span={8}>
          <Form.Item name="salaryCurrency" label={t('drawer.currencyLabel')}>
            <Input placeholder={t('drawer.currencyPlaceholder')} maxLength={8} />
          </Form.Item>
        </Col>
      </Row>

      <Form.Item name="sourceName" label={t('drawer.sourceLabel')}>
        <Input placeholder={t('drawer.sourcePlaceholder')} />
      </Form.Item>

      <Form.Item name="jobUrl" label={t('drawer.jobUrlLabel')}>
        <Input placeholder={t('drawer.jobUrlPlaceholder')} />
      </Form.Item>
    </>
  );
}

interface TextFieldProps {
  /** Leave the label to the card around the field. */
  bare?: boolean;
}

export function OpeningDescriptionField({ bare = false }: TextFieldProps) {
  const { t } = useTranslation('openings');
  return (
    <Form.Item
      name="description"
      {...(bare ? { style: { marginBottom: 0 } } : { label: t('drawer.descriptionLabel') })}
      extra={t('drawer.descriptionHelp')}
    >
      <Input.TextArea
        autoSize={{ minRows: 6, maxRows: bare ? 30 : 16 }}
        maxLength={MAX_TEXT}
        placeholder={t('drawer.descriptionPlaceholder')}
        aria-label={t('drawer.descriptionLabel')}
      />
    </Form.Item>
  );
}

export function OpeningNotesField({ bare = false }: TextFieldProps) {
  const { t } = useTranslation('openings');
  return (
    <Form.Item name="notes" {...(bare ? { style: { marginBottom: 0 } } : { label: t('drawer.notesLabel') })}>
      <Input.TextArea
        autoSize={{ minRows: 4, maxRows: bare ? 30 : 12 }}
        maxLength={MAX_TEXT}
        placeholder={t('drawer.notesPlaceholder')}
        aria-label={t('drawer.notesLabel')}
      />
    </Form.Item>
  );
}
