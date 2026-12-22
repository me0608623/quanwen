// Keep unrelated surveys and users separate. Do not retain completed decisions.
export class SubmissionWindow<Input, Result> {
  private readonly groups = new Map<
    string,
    Array<{ value: Input; resolve: (r: Result) => void; reject: (e: unknown) => void }>
  >();
  constructor(
    private readonly batch: (survey: string, values: Input[]) => Promise<Result[]>,
    private readonly limit: number,
  ) {}
  schedule(survey: string, value: Input): Promise<Result> {
    return new Promise((resolve, reject) => {
      let group = this.groups.get(survey);
      if (!group) {
        group = [];
        this.groups.set(survey, group);
        const current = group;
        setTimeout(() => {
          if (this.groups.get(survey) === current) this.groups.delete(survey);
          this.batch(
            survey,
            current.map((item) => item.value),
          )
            .then((results) => {
              if (results.length !== current.length) throw new Error('Incomplete submission batch');
              current.forEach((item, i) => item.resolve(results[i]));
            })
            .catch((error) => current.forEach((item) => item.reject(error)));
        }, 4);
      }
      group.push({ value, resolve, reject });
      if (group.length >= this.limit) this.groups.delete(survey);
    });
  }
}
