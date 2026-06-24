import { Type, type Static } from '@sinclair/typebox';

export const ConfigSchema = Type.Object({
  port: Type.Integer({ default: 3000 }),
  repository: Type.Object({
    // To add a new backend: implement ReservationRepository, add a Literal here,
    // add one case to repositoryFactory.ts. Nothing else changes. See journal.md Decision 1.
    implementation: Type.Union([Type.Literal('postgres-slot-lock')], {
      default: 'postgres-slot-lock',
    }),
  }),
  postgres: Type.Object({
    connectionString: Type.String(),
  }),
  logLevel: Type.Union(
    [
      Type.Literal('debug'),
      Type.Literal('info'),
      Type.Literal('warn'),
      Type.Literal('error'),
    ],
    { default: 'info' }
  ),
  logTransport: Type.Optional(
    Type.Object({
      target: Type.String(),
      options: Type.Optional(Type.Record(Type.String(), Type.Unknown())),
    })
  ),
  slotGranularityMinutes: Type.Union(
    ([5, 10, 15, 20, 30, 60] as const).map((v) => Type.Literal(v)) as ReturnType<
      typeof Type.Literal
    >[],
    { default: 15 }
  ),
});

export type Config = Static<typeof ConfigSchema>;
