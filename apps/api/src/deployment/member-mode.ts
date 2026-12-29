// Legacy seats remain available only in the isolated invitation regression suite.
export function memberMode() {
  return process.env.QW_CLOSED_BETA === '1' &&
    !(process.env.NODE_ENV === 'test' && process.env.USE_PG_MEM === 'true' &&
      process.env.QW_TRUST_FIXTURES === '1' && !process.env.RENDER);
}
