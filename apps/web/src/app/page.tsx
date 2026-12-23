import { BrandHome } from '@/components/brand/home';
import type { Metadata } from 'next';
import Link from 'next/link';
import { Plus } from 'lucide-react';
import { AgoraNav } from '@/components/marketing/agora-nav';
import { Wordmark, Arrow } from '@/components/marketing/agora-marks';
import { PaperPanel } from '@/components/marketing/paper-panel';
import { footerColumns } from '@/components/marketing/marketing-footer';
import s from '@/components/marketing/agora.module.css';

const title = '券問 QuanWen｜發問卷找對象，填問卷賺問幣';
const description =
  '雙邊問卷媒合平台。發問卷找到合適的填答者，填問卷累積問幣、兌換好禮，也可以透過互填交換回覆。';
const publicTitle = '券問 QuanWen｜發問卷、填問卷，讓好奇得到回應';
const publicIntro = '券問是臺灣的雙向問卷媒合平台，讓研究者找到合適的填答者，讓分享經驗的人獲得回饋。免登入體驗問卷設計、試填、逐題統計與問幣換券，探索企業合作方式。';
const share = {title:publicTitle, description:publicIntro, images:['/paper/birds.webp']};
export const metadata: Metadata = process.env.NEXT_PUBLIC_CLOSED_BETA === '1' ? {
  title:{absolute:publicTitle}, description:publicIntro, alternates:{canonical:'https://quanwen.tw/'},
  openGraph:{...share,locale:'zh_TW',type:'website',siteName:'券問 QuanWen',url:'https://quanwen.tw/'},
  twitter:{...share,card:'summary_large_image'},
} : {
  title: { absolute: title },
  description,
  openGraph: { title, description, locale: 'zh_TW', type: 'website', siteName: '券問 QuanWen' },
  twitter: { card: 'summary_large_image', title, description },
};

const roles = [
  {
    side: 'left',
    heading: '我要發問卷',
    line: '找到合適的填答者',
    benefit: '讓每份回覆都有價值',
    action: '建立問卷',
    href: '/dashboard/surveys/new',
  },
  {
    side: 'right',
    heading: '我要填問卷',
    line: '分享你的觀點',
    benefit: '累積問幣，兌換好禮',
    action: '探索問卷',
    href: '/tasks',
  },
] as const;
const steps = [
  {
    numeral: 'I',
    left: ['建立問卷', '自行編輯題目、匯入問卷，或用 AI 起草。'],
    right: ['挑選適合的問卷', '比較問卷主題、預估時間與獎勵。'],
  },
  {
    numeral: 'II',
    left: ['設定對象與獎勵', '依年齡、地區等條件媒合，設定回收目標與預算。'],
    right: ['完成填答', '依自己的經驗作答，中途離開也能從未完成問卷續答。'],
  },
  {
    numeral: 'III',
    left: ['分析有效回覆', '查看逐題統計與 AI 洞察，匯出分析資料。'],
    right: ['領取獎勵', '審核通過後，依問卷設定獲得問幣、優惠券或抽獎資格。'],
  },
];
const questions = [
  [
    '如何開始建立問卷？',
    <>
      選擇「建立問卷」並登入，完成題目、受眾與獎勵設定。先預覽填答流程，確認目標份數與預算後再發布。也可以先查看
      <Link href="/pricing">方案與費用</Link>。
    </>,
  ],
  [
    '填寫問卷後，多久可以獲得獎勵？',
    <>
      審核通過後，固定獎勵會存入錢包。需要人工複核的回覆會多一些等待時間。抽獎依各問卷公告的開獎時間辦理，可在
      <Link href="/tasks?tab=history" prefetch={false}>
        填答紀錄
      </Link>
      查看進度。
    </>,
  ],
  [
    '平台如何審核問卷回覆？',
    <>
      平台檢查填答時間、答題一致性與注意力檢核結果，必要時由 AI
      協助判讀。若認為回覆遭到誤判，可在填答紀錄提出申訴，申請人工複核。
    </>,
  ],
  [
    '問幣可以換什麼？',
    <>
      前往
      <Link href="/shop" prefetch={false}>
        獎勵商店
      </Link>
      查看可兌換的禮券與所需問幣。企業問卷發放的優惠券可在錢包查看，請留意適用門市與使用期限。
    </>,
  ],
] as const;

function Comparison() {
  return (
    <section className={s.comparison} id="how-it-works" aria-labelledby="steps-heading">
      <h2 id="steps-heading" className={s.title}>
        問卷媒合怎麼進行？
      </h2>
      <table>
        <thead>
          <tr>
            <th scope="col">發問卷</th>
            <th scope="col">
              <span className="sr-only">步驟</span>
            </th>
            <th scope="col">填問卷</th>
          </tr>
        </thead>
        <tbody>
          {steps.map(({ numeral, left, right }) => (
            <tr key={numeral} aria-label={`步驟 ${numeral}，${left[0]}與${right[0]}`}>
              <td id={numeral === 'III' ? 'analytics' : undefined}>
                <strong>{left[0]}</strong>
                <p>{left[1]}</p>
              </td>
              <th scope="row">
                <span>{numeral}</span>
              </th>
              <td>
                <strong>{right[0]}</strong>
                <p>{right[1]}</p>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

export default function HomePage() {
  if (process.env.NEXT_PUBLIC_CLOSED_BETA === '1') return <BrandHome />;
  return (
    <div className={s.home}>
      <link rel="preload" as="image" href="/agora/paper.webp" fetchPriority="high" />
      <AgoraNav />
      <main>
        <h1 className="sr-only">券問，發問卷與填問卷的媒合平台</h1>
        <section className={s.hero} id="modes" aria-label="選擇開始方式">
          {roles.map(({ side, heading, line, benefit, action, href }) => (
            <PaperPanel key={href} side={side}>
              <h2>{heading}</h2>
              <p>
                {line}
                <br />
                {benefit}
              </p>
              <Link href={href} prefetch={false} className={s.cta}>
                {action}
                <Arrow />
              </Link>
            </PaperPanel>
          ))}
        </section>
        <Comparison />
        <section className={s.exchange} id="mutual-flow">
          <div>
            <h2>有問卷，也願意幫忙填？</h2>
            <p>
              把問卷加入互惠池，與另一位發卷者配對。
              <br />
              雙方互填並通過審核，就能取得彼此的回覆。
            </p>
          </div>
          <Link className={s.cta} href="/mutual" prefetch={false}>
            開始互填
            <Arrow />
          </Link>
        </section>
        <section id="questions" className={s.faq} aria-labelledby="faq-heading">
          <h2 className={s.title} id="faq-heading">
            常見問題
          </h2>
          {questions.map(([q, a]) => (
            <details key={q}>
              <summary>
                {q}
                <Plus aria-hidden strokeWidth={1.3} />
              </summary>
              <p>{a}</p>
            </details>
          ))}
        </section>
      </main>
      <footer className={s.footer}>
        <Wordmark />
        <nav aria-label="更多資源">
          <Link href="/unfinished" prefetch={false}>
            未完成問卷
          </Link>
          {footerColumns
            .flatMap((column) => column.links)
            .map((item) => (
              <Link key={item.href} href={item.href} prefetch={false}>
                {item.label}
              </Link>
            ))}
        </nav>
      </footer>
    </div>
  );
}
