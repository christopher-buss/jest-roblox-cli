import type { StudioHostMessage } from "../../../../studio-host/messages.ts";
import type { ClientSideChannel } from "../../../../studio-host/protocol.ts";

export class HostReplies {
	private readonly queue: Array<Error | StudioHostMessage> = [];

	private isStopped = false;
	private waiter: ((message: Error | StudioHostMessage) => void) | undefined;

	constructor(channel: ClientSideChannel) {
		channel.onMessage((message) => {
			this.push(message);
		});
		channel.onClose(() => {
			this.push(new Error("studio-host closed the connection."));
		});
	}

	public async nextAsync(timeoutMs: number): Promise<StudioHostMessage> {
		const message = this.queue.shift() ?? (await this.waitAsync(timeoutMs));
		if (message instanceof Error) {
			this.queue.unshift(message);
			throw message;
		}

		if (message.type === "error") {
			throw new Error(message.message);
		}

		return message;
	}

	public stop(): void {
		this.isStopped = true;
	}

	private push(message: Error | StudioHostMessage): void {
		const { waiter } = this;
		this.waiter = undefined;
		if (waiter !== undefined) {
			waiter(message);
		} else if (!this.isStopped) {
			this.queue.push(message);
		}
	}

	private async waitAsync(timeoutMs: number): Promise<Error | StudioHostMessage> {
		return new Promise((resolve) => {
			const timer = setTimeout(() => {
				this.waiter = undefined;
				resolve(new Error(`studio-host sent no reply within ${timeoutMs.toString()}ms.`));
			}, timeoutMs);
			this.waiter = (message) => {
				clearTimeout(timer);
				resolve(message);
			};
		});
	}
}
