"use client";

import { BookOpen } from 'lucide-react';
import Link from '../layout/NavigationMotion';
import { useI18n } from '@/lib/client/i18n';

export default function HelpLink({ href = '/help' }) {
  const { t } = useI18n();
  const label = t('帮助文档', 'Help docs');

  return <Link href={href} aria-label={label} title={label} className="icon-button min-h-11 min-w-11 shrink-0 gap-1.5 px-2 text-xs font-medium">
    <BookOpen size={17} aria-hidden="true" />
    <span className="hidden sm:inline">{t('文档', 'Docs')}</span>
  </Link>;
}
