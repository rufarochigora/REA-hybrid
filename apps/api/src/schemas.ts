import { z } from 'zod';
import { validateDesign, type DesignParams, type SimParams } from '@hybrid/sim-core';

export const turbineSpecSchema = z.object({
  archetype: z.enum(['wt1', 'hawt2', 'multiblade', 'savonius', 'darrieus', 'helical', 'custom']),
  sizing: z.enum(['equalArea', 'equalRated']),
  matchSpeeds: z.boolean(),
  fixedSpeed: z.boolean().optional(),
  etaDrive: z.number().min(0.3).max(1).optional(),
  name: z.string().max(80).optional(),
  overrides: z.record(z.union([z.number(), z.string(), z.boolean()])).optional(),
  curve: z.object({ v: z.array(z.number().min(0).max(60)).min(2).max(200), p: z.array(z.number().min(0).max(100000)).min(2).max(200) }).optional(),
});

export const designSchema = z.record(z.unknown()).superRefine((d, ctx) => {
  let errs: string[] = [];
  try { errs = validateDesign(d as unknown as DesignParams); } catch { errs = ['Design parameters are incomplete or malformed']; }
  for (const message of errs) ctx.addIssue({ code: 'custom', message });
});

const scenarioSettings = z.object({
  seed: z.number().int().min(0).max(2_147_483_647),
  days: z.number().min(1).max(30),
  stepMin: z.union([z.literal(1), z.literal(5), z.literal(10), z.literal(15), z.literal(30), z.literal(60)]),
  startDayOfYear: z.number().int().min(1).max(365),
  psh: z.number().min(0.5).max(9),
  clearnessA: z.number().min(0.5).max(20),
  clearnessB: z.number().min(0.5).max(20),
  windMean: z.number().min(0.3).max(15),
  initialSoc: z.number().min(0).max(1),
  profile: z.enum(['baseline', 'stress', 'essential', 'custom']),
  managementEnabled: z.boolean(),
  pvEnabled: z.boolean(),
  windEnabled: z.boolean(),
  batteryEnabled: z.boolean(),
  turbine: turbineSpecSchema,
  faults: z.array(z.object({
    type: z.enum(['batteryDisconnected', 'cc1Failure', 'cc2Failure', 'overspeed', 'pvShading', 'sensorOffset', 'commsLoss', 'batteryOverTemp']),
    startHour: z.number().min(0).max(24 * 31), endHour: z.number().min(0).max(24 * 31), magnitude: z.number().optional(),
  })).max(30),
}).passthrough();

export const paramsSchema = z.object({ design: designSchema, scenario: scenarioSettings }).superRefine((p, ctx) => {
  const steps = (p.scenario.days * 24 * 60) / p.scenario.stepMin;
  if (steps > 60_000) ctx.addIssue({ code: 'custom', message: 'Too many steps: use a larger step or fewer days' });
});

export const asParams = (v: unknown): SimParams => v as SimParams;
