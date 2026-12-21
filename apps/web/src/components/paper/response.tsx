import type { CSSProperties, ReactNode } from 'react';
import { ClipboardList, Clock3, ShieldCheck, Ticket } from 'lucide-react';
import { estimateFillMinutes } from '@/lib/fill-time';
import { wenCoins } from '@/lib/rewards';
import { resolveAssetUrl } from '@/lib/resolve-asset-url';
import type { PublicSurvey } from '@/hooks/use-responses';
import { fontFamilyClass } from '@/components/survey-editor/survey-style-panel';
import s from './response.module.css';

type Cover = {title: string; description?: string | null; externalUrl?: string | null} & Partial<Pick<PublicSurvey,
  'theme' | 'estimatedMinutes' | 'isAnonymous' | 'rewardPoints' | 'rewardMode' | 'lotteryPrize' |
  'couponTitle' | 'isBrandSurvey' | 'coverImageUrl' | 'welcomeImages'>>;

export function ResponsePaper({ survey, count, navigation, children, sidebar }: {
  survey: Cover; count: number; navigation: ReactNode; children: ReactNode; sidebar?: ReactNode;
}) {
  const theme = survey.theme;
  const custom = theme?.backgroundColor;
  return (
    <main className={s.paper + ' ' + fontFamilyClass(theme?.fontFamily)} style={{
      '--paper-fill': custom && custom.toLowerCase() !== '#ffffff' ? custom : '#fdfaf5',
      '--qw-accent': theme?.accentColor || '#40532a',
    } as CSSProperties}>
      <header>
        <div className={s.navigation}>{navigation}</div>
        <div className={s.cover}>
          {survey.coverImageUrl && (
            // eslint-disable-next-line @next/next/no-img-element
            <img alt="" src={resolveAssetUrl(survey.coverImageUrl)} />
          )}
          <h1>{survey.title}</h1>
          {survey.description && <p>{survey.description}</p>}
          <div className={s.meta}>
            {survey.externalUrl ? <span>外部問卷</span> : <span><ClipboardList aria-hidden size={17}/>{count} 題</span>}
            {(survey.estimatedMinutes || (!survey.externalUrl && count > 0)) && <span>
              <Clock3 aria-hidden size={17}/>{survey.externalUrl ? '約' : survey.estimatedMinutes ? '基本填答時間' : '預估約'} {survey.estimatedMinutes || estimateFillMinutes(count)} 分鐘
            </span>}
            {survey.isAnonymous && <span><ShieldCheck aria-hidden size={17}/>匿名填答</span>}
            {survey.isBrandSurvey && survey.couponTitle && <span>優惠券 · {survey.couponTitle}</span>}
            {survey.rewardMode === 'lottery' ? <span><Ticket aria-hidden size={17}/>抽獎 · {survey.lotteryPrize || '獎品'}</span>
              : !!survey.rewardPoints && <span><Ticket aria-hidden size={17}/>獎勵 {wenCoins(survey.rewardPoints)}</span>}
          </div>
        </div>
      </header>
      <div className={s.layout}>
        <div className={s.sheet}>
          {survey.welcomeImages?.map((url, i) => (
            // eslint-disable-next-line @next/next/no-img-element
            <img className="mx-auto mb-4 max-h-72 max-w-full object-contain" key={url+i}
              src={resolveAssetUrl(url)} alt={'歡迎圖 '+(i+1)} />
          ))}
          {children}
        </div>
        {sidebar}
      </div>
    </main>
  );
}
