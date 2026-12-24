import { COMMERCE_DDL } from '../db/preview-commerce';
import { PREVIEW_WALLET_DDL } from '../db/preview-wallet';
import { expect, it, vi } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { sql } from 'drizzle-orm';
import type { AppDb } from '../db';
import * as schema from '../db/schema';
import { FULL_SCHEMA_DDL } from '../test-helpers/pglite-ddl';
import { GROWTH_DDL } from '../db/preview-growth';
import { growthOverview } from './growth-overview';
import { arm } from '../growth/experiment';

it('counts mature Taipei cohorts, deduplicates attribution and withholds small arms', async () => {
  const pg = new PGlite();
  vi.stubEnv('USE_PG_MEM','true');
  try {
    await pg.exec(FULL_SCHEMA_DDL + PREVIEW_WALLET_DDL + COMMERCE_DDL + GROWTH_DDL);
    const db = drizzle(pg, {schema}) as unknown as AppDb;
    const now = new Date('2027-02-05T00:00:00+08:00');
    const day = (n:number) => new Date(+now - n*86400000 + 5000);
    const [owner] = await db.insert(schema.users).values({
      role:'surveyor',email:'owner@example.invalid',displayName:'Owner',
    }).returning();
    const users = await db.insert(schema.users).values(Array.from({length:10},(_,i)=>({
      id:'00000000-0000-4000-8000-00000000000'+i,
      email:'reader'+i+'@example.invalid', role:'respondent' as const, displayName:'Reader',
    }))).returning();
    const tasks = await db.insert(schema.surveys).values(Array.from({length:6},(_,i)=>({
      title:'sensitive-'+i,surveyorId:owner.id,targetCount:100,status:'published' as const,
      type:'standard' as const,publishedAt:day(40),expiresAt:i===5?day(1):day(-10),
    }))).returning();
    const submit = (respondentId:string,t:number,n:number) => db.insert(schema.surveyResponses).values({
      respondentId,surveyId:tasks[t].id,submittedAt:day(n),status:'rewarded',
    });
    for (const [i,u] of users.entries()) {
      await submit(u.id,0,31);
      if (i<8) await submit(u.id,1,30);
      if (i<5) await submit(u.id,2,24);
      if (i<2) await submit(u.id,3,1);
      const seen=day(5).toISOString();
      await db.execute(sql`INSERT INTO task_recommendations(member_id,survey_id,day,source,fresh,low,seen_at,clicked_at)
        VALUES(${u.id},${tasks[4].id},'2027-01-31','personal',false,false,${seen},${seen})`);
      if (arm(u.id,+now)==='B') await submit(u.id,4,4);
    }
    const r = await growthOverview(db,now);
    expect(r?.retention).toEqual([8,5,2].map(returned=>({eligible:10,returned})));
    expect(r?.arms).toEqual(['A','B'].map(a=>({arm:a,members:5,seen:5,clicks:5,valid:a==='A'?0:5})));
    expect(r?.distribution).toEqual({surveys:5,underserved:4,topShare:1,alert:false});
    expect(JSON.stringify(r)).not.toMatch(/sensitive|example|00000000-/);
    const early=new Date(+day(4)-1000).toISOString();
    await db.execute(sql`INSERT INTO task_recommendations(member_id,survey_id,day,source,fresh,low,seen_at,clicked_at)
      VALUES(${users[1].id},${tasks[4].id},'2027-02-01','personal',false,false,${early},${early})`);
    const doubleCount = await growthOverview(db,now);
    expect(doubleCount?.arms?.[1]).toEqual({arm:'B',members:5,seen:6,clicks:6,valid:5});
    const late=day(1).toISOString();
    await db.execute(sql`INSERT INTO task_recommendations(member_id,survey_id,day,source,fresh,low,seen_at,clicked_at)
      VALUES(${users[1].id},${tasks[4].id},'2027-02-04','personal',false,false,${late},${late})`);
    const immatureDay = await growthOverview(db,now);
    expect(immatureDay?.arms?.[1]).toEqual({arm:'B',members:5,seen:6,clicks:6,valid:5});
    await db.execute(sql`UPDATE task_recommendations SET seen_at=NULL,clicked_at=NULL WHERE member_id=${users[0].id}`);
    expect((await growthOverview(db,now))?.arms).toEqual([]);
    // The return day is incomplete one second before local midnight.
    expect((await growthOverview(db,new Date(+now-1000)))?.retention[2]).toBeNull();
  } finally { vi.unstubAllEnvs(); await pg.close(); }
},90000);
