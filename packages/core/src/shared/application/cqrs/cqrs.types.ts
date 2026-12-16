export interface Command<TType extends string = string> {
  readonly type: TType;
}

export interface Query<TType extends string = string> {
  readonly type: TType;
}

export interface CommandHandler<TCommand extends Command, TResult = void> {
  execute(command: TCommand): Promise<TResult> | TResult;
}

export interface QueryHandler<TQuery extends Query, TResult> {
  execute(query: TQuery): Promise<TResult> | TResult;
}
