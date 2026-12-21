import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { HealthView } from './health';
import { Performance } from './recommendations';

vi.mock('@/lib/api',()=>({api:{}}));

it('distinguishes an unavailable job ledger from a healthy empty queue',()=>{
  render(<HealthView data={{
    jobs:null,requests:0,errors:0,p95:null,latency:null,failures:0,limited:0,attempts:0,
    backups:0,rescued:0,events:[],uptime:20,commit:null,at:Date.now(),
    deployment:{state:'checking',at:null,tries:1},
  }}/>);
  expect(screen.getByText(/資料庫或佇列無法讀取/)).toBeTruthy();
  expect(screen.queryByText('服務運作正常')).toBeNull();
});

it('treats pending review as undecided and preserves a zero exposure rate',()=>{
  render(<Performance data={{groups:[
    {source:'total',placed:16,seen:8,clicked:4,started:3,sent:3,valid:1,rejected:1,low:0,fresh:2},
  ],hours:null,filled:0}}/>);
  expect(screen.getAllByText('50.0%')).toHaveLength(3);
  expect(screen.getByText('75.0%')).toBeTruthy();
  expect(screen.getByText('0.0%')).toBeTruthy();
  expect(screen.getByText('—')).toBeTruthy();
});
