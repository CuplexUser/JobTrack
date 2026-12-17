/**
 * The fields of an application, as form inputs.
 *
 * Shared by the panel that logs a new application and by the application's own page, where
 * the same fields are edited in place. The company field is an autocomplete over companies
 * already tracked, so a second spelling never gets created by accident.
 */

import { useMemo } from 'react';
import { AutoComplete, Col, DatePicker, Form, Input, InputNumber, Row, Select, Space, Typography, type FormInstance } from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import { useTranslation } from 'react-i18next';
import {
  APPLICATION_STATUSES,
  WORK_MODES,
  WORK_MODE_LABELS,
  type JobApplicationDetail,
} from '@jobtrack/shared';
import { useCompanySuggestions, useDuplicateCheck, useTags } from '../api/hooks.js';
import { useDebounced } from '../hooks/useDebounced.js';
import { useStatusLabel } from '../hooks/useLabels.js';
import { DuplicateAlert } from './DuplicateAlert.js';

export interface ApplicationFormValues {
  companyName: string;
  jobTitle: string;
  appliedOn: Dayjs;
  status: string;
  jobUrl?: string | null;
  location?: string | null;
  workMode: string;
  sourceName?: string | null;
  salaryMin?: number | null;
  salaryMax?: number | null;
  salaryCurrency?: string | null;
  followUpOn?: Dayjs | null;
  tags?: string[];
}

export function toFormValues(application: JobApplicationDetail): ApplicationFormValues {
  return {
    companyName: application.company.name,
    jobTitle: application.jobTitle,
    appliedOn: dayjs(application.appliedOn),
    status: application.status,
    jobUrl: application.jobUrl,
    location: application.location,
    workMode: application.workMode,
    sourceName: application.sourceName,
    salaryMin: application.salaryMin,
    salaryMax: application.salaryMax,
    salaryCurrency: application.salaryCurrency,
    followUpOn: application.followUpOn ? dayjs(application.followUpOn) : null,
    tags: application.tags.map((tag) => tag.name),
  };
}

/** What the API takes. */
export function toPayload(values: ApplicationFormValues) {
  const text = (value: string | null | undefined) => value?.trim() || null;
  return {
    companyName: (values.companyName ?? '').trim(),
    jobTitle: (values.jobTitle ?? '').trim(),
    appliedOn: values.appliedOn?.format('YYYY-MM-DD'),
    status: values.status,
    jobUrl: text(values.jobUrl),
    location: text(values.location),
    workMode: values.workMode,
    sourceName: text(values.sourceName),
    salaryMin: values.salaryMin ?? null,
    salaryMax: values.salaryMax ?? null,
    salaryCurrency: text(values.salaryCurrency),
    followUpOn: values.followUpOn?.format('YYYY-MM-DD') ?? null,
    tags: values.tags ?? [],
  };
}

/**
 * The duplicate check for the company and title being typed, debounced. `excludeId` leaves
 * out the application being edited.
 */
export function useTypedDuplicateCheck(
  form: FormInstance<ApplicationFormValues>,
  { enabled, excludeId }: { enabled: boolean; excludeId?: string },
) {
  // Watched so the check reacts to typing rather than to blur.
  const companyName = Form.useWatch('companyName', form) ?? '';
  const jobTitle = Form.useWatch('jobTitle', form) ?? '';
  return useDuplicateCheck({
    company: useDebounced(companyName, 300),
    title: useDebounced(jobTitle, 300),
    ...(excludeId ? { excludeId } : {}),
    enabled,
  });
}

/**
 * The duplicate warning for an application being edited.
 *
 * Editing is not applying: on a record that already exists the panel has nothing to say until
 * the company or the title actually changes. Without this, opening Edit on one of a genuine
 * pair of duplicates greets you with a red "you have already applied for this exact role"
 * about the very record you are looking at: correct, useless, and alarming.
 */
export function EditedDuplicateAlert({ application }: { application: JobApplicationDetail }) {
  const form = Form.useFormInstance<ApplicationFormValues>();
  const companyName = Form.useWatch('companyName', form) ?? '';
  const jobTitle = Form.useWatch('jobTitle', form) ?? '';
  const changed =
    companyName.trim() !== application.company.name.trim() || jobTitle.trim() !== application.jobTitle.trim();
  const { data, isFetching } = useTypedDuplicateCheck(form, { enabled: changed, excludeId: application.id });
  return changed ? <DuplicateAlert check={data} loading={isFetching} /> : null;
}

export function ApplicationDetailsFields() {
  const { t } = useTranslation('applications');
  const statusLabel = useStatusLabel();
  const form = Form.useFormInstance<ApplicationFormValues>();
  const companyName = useDebounced(Form.useWatch('companyName', form) ?? '', 300);
  const { data: suggestions } = useCompanySuggestions(companyName);
  const { data: tagData } = useTags();

  const companyOptions = useMemo(
    () =>
      (suggestions?.companies ?? []).map((company) => ({
        value: company.name,
        label: (
          <Space>
            <span>{company.name}</span>
            {company.applicationCount > 0 && (
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                {t('drawer.applicationCount', { count: company.applicationCount })}
              </Typography.Text>
            )}
          </Space>
        ),
      })),
    [suggestions, t],
  );

  const tagOptions = useMemo(
    () => (tagData?.tags ?? []).map((tag) => ({ value: tag.name, label: tag.name })),
    [tagData],
  );

  return (
    <>
      <Row gutter={16}>
        <Col span={12}>
          <Form.Item
            name="companyName"
            label={t('drawer.fields.company')}
            rules={[{ required: true, whitespace: true, message: t('drawer.rules.companyRequired') }]}
          >
            <AutoComplete
              options={companyOptions}
              placeholder={t('drawer.companyPlaceholder')}
              filterOption={false}
              allowClear
            />
          </Form.Item>
        </Col>
        <Col span={12}>
          <Form.Item
            name="jobTitle"
            label={t('drawer.fields.jobTitle')}
            rules={[{ required: true, whitespace: true, message: t('drawer.rules.jobTitleRequired') }]}
          >
            <Input placeholder={t('drawer.jobTitlePlaceholder')} />
          </Form.Item>
        </Col>
      </Row>

      <Row gutter={16}>
        <Col span={8}>
          <Form.Item
            name="appliedOn"
            label={t('drawer.fields.appliedOn')}
            rules={[{ required: true, message: t('drawer.rules.dateRequired') }]}
          >
            <DatePicker style={{ width: '100%' }} format="YYYY-MM-DD" />
          </Form.Item>
        </Col>
        <Col span={8}>
          <Form.Item name="status" label={t('drawer.fields.status')}>
            <Select
              options={APPLICATION_STATUSES.map((s) => ({ value: s, label: statusLabel(s) }))}
            />
          </Form.Item>
        </Col>
        <Col span={8}>
          <Form.Item name="followUpOn" label={t('drawer.fields.followUpOn')}>
            <DatePicker style={{ width: '100%' }} format="YYYY-MM-DD" allowClear />
          </Form.Item>
        </Col>
      </Row>

      <Row gutter={16}>
        <Col span={8}>
          <Form.Item name="workMode" label={t('drawer.fields.workMode')}>
            <Select options={WORK_MODES.map((m) => ({ value: m, label: WORK_MODE_LABELS[m] }))} />
          </Form.Item>
        </Col>
        <Col span={8}>
          <Form.Item name="location" label={t('drawer.fields.location')}>
            <Input placeholder={t('drawer.locationPlaceholder')} />
          </Form.Item>
        </Col>
        <Col span={8}>
          <Form.Item name="sourceName" label={t('drawer.fields.source')}>
            <Input placeholder={t('drawer.sourcePlaceholder')} />
          </Form.Item>
        </Col>
      </Row>

      <Row gutter={16}>
        <Col span={8}>
          <Form.Item name="salaryMin" label={t('drawer.fields.salaryFrom')}>
            <InputNumber style={{ width: '100%' }} min={0} step={10000} />
          </Form.Item>
        </Col>
        <Col span={8}>
          <Form.Item name="salaryMax" label={t('drawer.fields.salaryTo')}>
            <InputNumber style={{ width: '100%' }} min={0} step={10000} />
          </Form.Item>
        </Col>
        <Col span={8}>
          <Form.Item name="salaryCurrency" label={t('drawer.fields.currency')}>
            <Input placeholder={t('drawer.currencyPlaceholder')} maxLength={8} />
          </Form.Item>
        </Col>
      </Row>

      <Form.Item name="jobUrl" label={t('drawer.fields.jobUrl')}>
        <Input placeholder={t('drawer.jobUrlPlaceholder')} />
      </Form.Item>

      <Form.Item name="tags" label={t('drawer.fields.tags')}>
        <Select
          mode="tags"
          options={tagOptions}
          placeholder={t('drawer.tagsPlaceholder')}
          tokenSeparators={[',']}
        />
      </Form.Item>
    </>
  );
}
