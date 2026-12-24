import {FieldTour} from "@/components/brand/field-tour";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import Image from "next/image";
import {
  ArrowRight,
  ChevronDown,
  ClipboardPenLine,
  UsersRound,
  ChartNoAxesCombined,
  MonitorCheck,
  ListChecks,
  TicketCheck,
  Handshake,
  LockKeyhole,
  ClipboardCheck,
  ChartPie,
  FileSearch,
  Files,
  ScanLine,
  Store,
  MapPin,
  Wallet,
  ArrowLeftRight,
} from "lucide-react";
import { chapters, productIds, type Chapter } from "@/lib/brand-pages";
import { catalog } from "@/components/brand/catalog";
import { BrandFrame, Swash } from "@/components/brand/frame";
import s from "@/components/brand/home.module.css";
import p from "@/components/brand/product.module.css";

const symbols = {
  create: [ClipboardPenLine, UsersRound, ChartNoAxesCombined],
  answer: [ListChecks, MonitorCheck, Wallet],
  exchange: [ClipboardPenLine, Handshake, LockKeyhole],
  analysis: [ClipboardCheck, ChartPie, FileSearch],
  external: [Files, ArrowLeftRight, TicketCheck],
  business: [MapPin, ScanLine, Store],
};
export const dynamicParams = false;
export function generateStaticParams() {
  return productIds.map((slug) => ({ slug }));
}
type Props = { params: Promise<{ slug: string }> };
async function getId({ params }: Props) {
  const { slug } = await params;
  return productIds.find((id) => id === slug) ?? notFound();
}
export async function generateMetadata(props: Props): Promise<Metadata> {
  const id = await getId(props);
  const item = catalog[id];
  const url = "https://quanwen.tw/products/" + id;
  const title = chapters[id] + "｜" + item.hero[1].slice(0, -1);
  const share = {
    title: title + " · 券問 QuanWen",
    description: item.description,
    images: ["/paper/" + id + ".webp"],
  };
  return {
    title,
    description: item.description,
    alternates: { canonical: url },
    openGraph: { ...share, url, locale: "zh_TW", type: "website" },
    twitter: { ...share, card: "summary_large_image" },
  };
}
export default async function ProductPage(props: Props) {
  return <Product id={await getId(props)} />;
}
function Product({ id }: { id: Chapter }) {
  const item = catalog[id];
  return (
    <BrandFrame section={id}>
      <div className={p.paper}>
        <section className={p.hero}>
          <div>
            <h1>
              {item.hero[0]}
              <br />
              {item.hero[1]}
            </h1>
            <p>{item.description}</p>
            <div className={p.actions}>
              <a className={s.cta} href={"/experience#" + item.demo}>
                {item.action}
                <ArrowRight />
              </a>
              {id === "business" && <a href="#partner">洽詢企業合作</a>}
              {id === "external" && <a href="#contact">洽詢整合</a>}
            </div>
            {item.note && <small>{item.note}</small>}
          </div>
          <Image
            key={id}
            width={627}
            height={418}
            alt=""
            src={"/paper/" + id + ".webp"}
            unoptimized
            priority
          />
        </section>
        <section className={p.guide}>
          <h2>
            <Swash />
            {item.heading}
            <Swash />
          </h2>
          <ol>
            {item.steps.map(([title, desc], i) => {
              const Icon = symbols[id][i];
              return (
                <li key={title} data-reveal="">
                  <Icon aria-hidden width={48} height={48} strokeWidth={1.2} />
                  <h3>
                    <i>0{i + 1}</i> {title}
                  </h3>
                  <p>{desc}</p>
                </li>
              );
            })}
          </ol>
          {id === "create" && (
            <a href="/experience#logic">
              試試條件跳題 <ArrowRight size={18} />
            </a>
          )}
        </section>
      </div>
      {id === "create" && <FieldTour />}
      <section className={p.questions}>
        <h2>常見問題</h2>
        {item.faq.map(([title, desc]) => (
          <details key={title} name="product-faq">
            <summary>
              {title}
              <ChevronDown width={18} />
            </summary>
            <p>{desc}</p>
          </details>
        ))}
      </section>
    </BrandFrame>
  );
}
