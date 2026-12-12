/**
 * When an opening closes, and a warning when that is close or already past.
 *
 * An opening with time to spare shows its date in plain text: a list where every row carries
 * a colored tag warns about nothing.
 */

import { Space, Tag, Tooltip, Typography } from 'antd';
import { ClockCircleOutlined, CloseCircleOutlined } from '@ant-design/icons';
import { useTranslation } from 'react-i18next';
import { daysUntil, deadlineStatus, type Deadline } from '@jobtrack/shared';

export interface DeadlineTagProps {
  opening: Deadline;
  /** Just the date, for an opening that is dealt with and no longer needs a warning. */
  quiet?: boolean;
}

export function DeadlineTag({ opening, quiet = false }: DeadlineTagProps) {
  const { t } = useTranslation('openings');
  const { deadlineOn, withdrawnOn } = opening;
  const status = quiet ? 'open' : deadlineStatus(opening);

  // A passed deadline and an ad taken down early end the opening alike, so both read
  // "Expired"; only the tooltip says which it was.
  if (status === 'expired') {
    return (
      <Tooltip
        title={
          withdrawnOn
            ? t('deadline.withdrawnTip', { date: withdrawnOn })
            : t('deadline.expiredTip', { date: deadlineOn })
        }
      >
        <Tag color="red" icon={<CloseCircleOutlined />}>
          {t('deadline.expired')}
        </Tag>
      </Tooltip>
    );
  }

  if (!deadlineOn) return <Typography.Text type="secondary">—</Typography.Text>;
  if (status === 'open') return <span>{deadlineOn}</span>;

  const days = daysUntil(deadlineOn);
  return (
    <Space size={6} wrap>
      <Tag color="orange" icon={<ClockCircleOutlined />} style={{ marginInlineEnd: 0 }}>
        {days === 0 ? t('deadline.lastDay') : t('deadline.daysLeft', { count: days })}
      </Tag>
      <Typography.Text type="secondary">{deadlineOn}</Typography.Text>
    </Space>
  );
}
