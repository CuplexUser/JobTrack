/**
 * The top of a page that is edited in place (`usePageEdit`): title on the left, actions on the
 * right, and while editing, Cancel and Save instead of the page's own actions.
 */

import type { ReactNode } from 'react';
import { Button, Flex, Popconfirm, Space, theme, type FormInstance } from 'antd';
import { SaveOutlined } from '@ant-design/icons';
import { useTranslation } from 'react-i18next';
import type { PageEdit } from '../hooks/usePageEdit.js';

/** The height of the app's own sticky header, which the bar stops under. */
const APP_HEADER_HEIGHT = 64;

/**
 * Sticks to the top while editing, since the fields run longer than the screen. Its parent
 * must not be a `Space`: that boxes each child in, and a sticky element cannot leave its box.
 */
export function PageEditBar({ editing, children }: { editing: boolean; children: ReactNode }) {
  const { token } = theme.useToken();
  return (
    <Flex
      justify="space-between"
      align="flex-start"
      wrap
      gap={12}
      style={
        editing
          ? {
              position: 'sticky',
              top: APP_HEADER_HEIGHT,
              zIndex: 5,
              paddingBlock: 12,
              background: token.colorBgLayout,
            }
          : undefined
      }
    >
      {children}
    </Flex>
  );
}

export function PageEditActions<Values>({ edit, form }: { edit: PageEdit; form: FormInstance<Values> }) {
  const { t } = useTranslation();
  return (
    <Space>
      <Popconfirm
        title={t('pageEdit.discardTitle')}
        okText={t('pageEdit.discard')}
        okButtonProps={{ danger: true }}
        cancelText={t('pageEdit.keepEditing')}
        disabled={!edit.dirty}
        onConfirm={edit.cancel}
      >
        <Button disabled={edit.saving} onClick={edit.dirty ? undefined : edit.cancel}>
          {t('pageEdit.cancel')}
        </Button>
      </Popconfirm>
      <Button
        type="primary"
        icon={<SaveOutlined />}
        loading={edit.saving}
        disabled={!edit.dirty}
        onClick={() => form.submit()}
      >
        {t('pageEdit.save')}
      </Button>
    </Space>
  );
}
