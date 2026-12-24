// Keep unrelated surveys and users separate. Do not retain completed decisions.
interface Pending<Input, Result> {
  value: Input;
  resolve: (r: Result) => void;
  reject: (e: unknown) => void;
}
interface Group<Input, Result> {
  items: Pending<Input, Result>[];
  timer: ReturnType<typeof setTimeout> | undefined;
  flushed: boolean;
  units: number;
}
export class SubmissionWindow<Input, Result> {
  private readonly groups = new Map<string, Group<Input, Result>>();
  constructor(
    private readonly batch: (survey: string, values: Input[]) => Promise<Result[]>,
    private readonly limit: number,
  ) {}
  schedule(survey: string, value: Input, cost = 1): Promise<Result> {
    return new Promise((resolve, reject) => {
      let group = this.groups.get(survey);
      const units = Number.isFinite(cost) ? Math.max(1, Math.ceil(cost)) : this.limit;
      if (group && group.units + units > this.limit) {
        this.flush(survey, group);
        group = undefined;
      }
      if (!group) {
        group = { items: [], units: 0, timer: undefined, flushed: false };
        const current = group;
        current.timer = setTimeout(() => this.flush(survey, current), 4);
        this.groups.set(survey, current);
      }
      group.items.push({ value, resolve, reject });
      group.units += units;
      if (group.units >= this.limit && !group.flushed) {
        this.flush(survey, group);
      }
    });
  }
  private flush(survey: string, group: Group<Input, Result>) {
    if (group.flushed) return;
    group.flushed = true;
    if (this.groups.get(survey) === group) this.groups.delete(survey);
    clearTimeout(group.timer);
    void Promise.resolve().then(() => this.dispatch(survey, group.items));
  }
  private dispatch(survey: string, items: Pending<Input, Result>[]) {
    let results: Promise<Result[]>;
    try {
      results = this.batch(
        survey,
        items.map((item) => item.value),
      );
    } catch (error) {
      items.forEach((item) => item.reject(error));
      return;
    }
    results
      .then((r) => {
        if (r.length !== items.length) throw new Error('Incomplete submission batch');
        items.forEach((item, i) => item.resolve(r[i]));
      })
      .catch((error) => items.forEach((item) => item.reject(error)));
  }
}
