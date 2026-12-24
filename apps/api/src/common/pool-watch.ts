import { ResourceWindow } from './resource-window';
import { WatchEdges } from './watch-edges';

export class PoolWatch {
  private readonly resource = new ResourceWindow();
  private readonly edges = new WatchEdges();

  constructor(private readonly emit: (event: string) => void) {}

  private push(event: string | null): void {
    if (event !== null) this.emit(event);
  }

  sample(rssMiB: number, waiting: number): void {
    this.resource.observe(rssMiB, waiting);
    const { high, growing, congested } = this.resource.snapshot();
    this.push(this.edges.setActive('high', high));
    this.push(this.edges.setActive('growing', growing));
    this.push(this.edges.setActive('congested', congested));
  }

  connection(down: boolean): void {
    this.push(this.edges.setActive('connection', down));
  }

  queue(late: boolean): void {
    this.push(this.edges.setActive('queue', late));
  }

  snapshot() {
    return { ...this.resource.snapshot(), alerts: this.edges.active() };
  }
}
