/**
 * An opening's fit against the profile: the score at a glance, and the reasons behind it on
 * hover, so a surprising rank can be understood rather than taken on faith.
 */

import { Space, Tag, Tooltip, Typography } from 'antd';
import { CheckCircleOutlined, CloseCircleOutlined, MinusCircleOutlined } from '@ant-design/icons';
import { useTranslation } from 'react-i18next';
import { fitPoints, type FitResult } from '@jobtrack/shared';

function colorFor(score: number): string {
  if (score >= 70) return 'green';
  if (score >= 45) return 'gold';
  return 'default';
}

export function FitBadge({ fit }: { fit: FitResult | null }) {
  const { t, i18n } = useTranslation('fit');
  if (!fit) return null;

  const points = (value: number) => value.toLocaleString(i18n.language, { maximumFractionDigits: 1 });
  const total = fitPoints(fit.reasons);

  const details = (
    <Space direction="vertical" size={2}>
      {fit.reasons.map((reason) => (
        <Space key={`${reason.factor}-${reason.label}`} size={6} align="start">
          {reason.effect === 'plus' ? (
            <CheckCircleOutlined style={{ color: '#52c41a' }} />
          ) : reason.effect === 'minus' ? (
            <CloseCircleOutlined style={{ color: '#ff4d4f' }} />
          ) : (
            <MinusCircleOutlined />
          )}
          <span>
            {t(reason.i18nKey, reason.i18nParams ?? {})}{' '}
            <span style={{ opacity: 0.75, whiteSpace: 'nowrap' }}>
              {reason.possible > 0
                ? t('points', { points: points(reason.points), possible: points(reason.possible) })
                : t('penalty', { points: points(-reason.points) })}
            </span>
          </span>
        </Space>
      ))}
      {total.possible > 0 && (
        <strong>{t('total', { points: points(total.earned), possible: points(total.possible) })}</strong>
      )}
      {!fit.semanticUsed && (
        <Typography.Text style={{ color: 'inherit', opacity: 0.75, fontSize: 12 }}>
          {t('semanticPending')}
        </Typography.Text>
      )}
    </Space>
  );

  return (
    <Tooltip title={details}>
      <Tag color={colorFor(fit.score)} style={{ marginInlineEnd: 0, minWidth: 44, textAlign: 'center' }}>
        {fit.score}
      </Tag>
    </Tooltip>
  );
}
