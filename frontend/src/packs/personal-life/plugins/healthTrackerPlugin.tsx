import { Activity, CalendarClock, type HeartPulse, IdCard, NotebookPen, Pill, Thermometer } from 'lucide-react';
import {
  HealthAppointmentsView,
  HealthCareItemsView,
  HealthMeasurementsView,
  HealthMedicationsView,
  HealthProfileView,
  HealthSymptomsView,
} from '../../../features/workspace/HealthTrackerView';
import type { PluginModule } from '../../../features/workspace/plugins/types';

/**
 * One store, one tab per job in the Health hub section (after Routines, Meals
 * and Workouts). The plugin's own id, `health-tracker`, is the Measurements
 * tab so existing routes and deep links keep working.
 */
const plugin: PluginModule = {
  activate(ctx) {
    const view = (id: string, label: string, icon: typeof HeartPulse, order: number, component: Parameters<typeof ctx.addView>[0]['component']) =>
      ctx.addView({ id, label, icon, order, mode: 'life', section: 'Home & Wellbeing', component });
    view('health-tracker', 'Measurements', Activity, 41, HealthMeasurementsView);
    view('health-medications', 'Medications', Pill, 42, HealthMedicationsView);
    view('health-symptoms', 'Symptoms', Thermometer, 43, HealthSymptomsView);
    view('health-appointments', 'Appointments', CalendarClock, 44, HealthAppointmentsView);
    view('health-profile', 'Health profile', IdCard, 45, HealthProfileView);
    view('health-care-items', 'Care items', NotebookPen, 46, HealthCareItemsView);
  },
};

export default plugin;
