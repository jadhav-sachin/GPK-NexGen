// Test-only replacement pack with unrelated identifiers, multilingual text and nullable history.
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'

export const suppliedDirectory = new URL('../data/source/', import.meta.url)
export const filenames = ['department_directory.csv', 'grievance_category_master.csv', 'mock_grievance_history.csv'] as const

export async function writeTestPack(directory: string) {
  const sources = [
    {
      department_id: 'test-dep', department_name: 'Test desk', service_scope: 'test service',
      jurisdiction_type: 'broad', jurisdiction_mapping: 'test area', contact_email_demo: 'desk@example.invalid',
      contact_channel: 'demo', mock_webhook_id: 'test-only', is_real_contact: 'False', notes: 'test only',
    },
    {
      category_id: 'test-cat', category: 'Test group', subcategory: 'Test subtype',
      responsible_department_id: 'test-dep', responsible_department: 'Test desk', default_assignee: 'Test team',
      sla_days: '7', sensitive: 'False', identity_hiding: 'True', default_priority: 'HIGH',
      auto_resolution_allowed: 'False', policy_note: 'Test policy note',
    },
    {
      grievance_id: 'test-history', complaint_text: ' पाणी, "चाचणी"\r\nदुसरी ओळ ', category_id: 'test-cat',
      category: 'Earlier group', subcategory: 'Earlier subtype', department_id: 'test-dep',
      broad_location_taluka: 'test area', broad_location_locality: 'test locality',
      submission_date: '2024-02-29', resolution_date: null, status: 'Submitted', resolution_text: null,
      citizen_feedback: '', priority: 'old priority', sla_days: '5', sensitive: 'True', identity_hiding: 'False',
      resolution_actor: null, ai_auto_closed: 'False', data_origin: 'test-only',
    },
  ]
  for (const [index, source] of sources.entries()) {
    const entries = Object.entries(source)
    const values = entries.map(([, value]) => value === null ? '' : '"' + value.replaceAll('"', '""') + '"')
    await writeFile(join(directory, filenames[index]!), entries.map(([key]) => key).join(',') + '\n' + values.join(',') + '\n')
  }
}
