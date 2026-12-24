import {it, expect} from 'vitest';
import {permitted} from './closed-access';

it('allows eligible issuers to read only approved research paths',()=>{
  const id = '10000000-0000-4000-8000-000000000001';
  for (const suffix of ['conversion','analytics/power','analytics/scale-reliability','analytics/regression']) {
    const path = 'surveys/'+id+'/'+suffix;
    for(const kind of ['merchant','surveyor']) {
      expect(permitted('GET '+path,kind)).toBe(true);
      for (const prefix of ['PATCH ','POST ','DELETE ']) expect(permitted(prefix+path,kind)).toBe(false);
      expect(permitted('GET '+path+'/private',kind)).toBe(false);
    }
    expect(permitted('GET '+path,'respondent')).toBe(false);
  }
  for (const key of ['POST ai/analyze-responses','GET surveys/'+id+'/analytics/other','POST wallet/withdraw']) {
    expect(permitted(key,'surveyor')).toBe(false);
  }
});
