
let promiseSequence: Array<() => Promise<unknown>> = [
	() => Promise.resolve(1),
	() => new Promise((onSuccess, onFail) => onSuccess(2)),
	() => new Promise((onSuccess, onFail) => onFail('fake error')),
	() => new Promise((onFinish, onError) => onFinish(3))
];

export const executePromiseSequence = (promiseSequence: Array<() => Promise<unknown>>, delay?: number): Promise<PromiseSettledResult<unknown>[]> => {
	
	const startSequence = (): Promise<PromiseSettledResult<unknown>[]> => {
		let stopReason: unknown = null;
		return (
			promiseSequence.reduce(
				(chain, promiseStarter) => {
					return (
						chain
							.then(list => {
								// sequenza interrotta: l'azione non parte e riceve lo stesso errore
								if( stopReason !== null ) {
									return [...list, {status: 'rejected' as const, reason: stopReason}];
								}
								return (
								Promise.resolve()
										.then(() => promiseStarter())
										.then(value => [...list, {status: 'fulfilled' as const, value}])
										.catch((reason: unknown) => {
											// log('errore in executePromiseSequence');
											// log(reason);
											return [...list, {status: 'rejected' as const, reason}];
									})
								);
							})
					)
				},
				Promise.resolve([] as PromiseSettledResult<unknown>[])
			)
		)
	};
	
	if( !!delay ) {
		return (
			new Promise<void>(onFinish => setTimeout(onFinish, delay))
				.then(startSequence)
		);
}

	return startSequence();

}
