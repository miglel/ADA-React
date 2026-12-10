import exampleImage from './example-image.json';
import type { Minute, Project } from './minutes-store';

const portal = 'example-portal';
const support = 'example-support';

export function minuteExamples(now: number) {
  const projects: Project[] = [
    { id: portal, name: 'Portal interno (ejemplo)', description: 'Rediseño de la entrada y la navegación del portal de colaboradores.', owner: 'Ana Torres', createdAt: now },
    { id: support, name: 'Mesa de servicio (ejemplo)', description: 'Seguimiento a la atención de solicitudes y al flujo de escalamiento.', owner: 'Luis Rivera', createdAt: now },
  ];
  const minutes: Minute[] = [
    {
      id: 'example-portal-minute', projectId: portal, title: 'Revisión del piloto del portal interno', meetingDate: '2026-11-27',
      createdAt: now, updatedAt: now, template: 'Seguimiento de proyecto',
      images: [{ id: 'portal-wireframe', name: 'Boceto del portal interno.png', data: exampleImage }],
      content: [
        '> Minuta de ejemplo con datos ficticios. Puedes editarla, pedir ajustes o exportarla.',
        '## Objetivo de la sesión\n\nRevisar el piloto del portal con el equipo de Operaciones y confirmar el alcance de la siguiente entrega.',
        '## Avances\n\nSe probaron diez recorridos. Ocho quedaron aprobados y dos requieren correcciones en navegación móvil.',
        '![Boceto del portal interno con sus secciones y tarjetas](ada-image:portal-wireframe)',
        '```chart\n{"type":"bar","title":"Recorridos del piloto por estado","unit":"recorridos","data":[{"label":"Aprobados","value":8},{"label":"Por corregir","value":2}]}\n```',
        '## Acuerdos de seguimiento\n\n| Acuerdo | Responsable | Fecha |\n| --- | --- | --- |\n| Corregir navegación móvil | Ana Torres | 2 dic 2026 |\n| Probar el acceso con lectores de pantalla | Bruno Díaz | 4 dic 2026 |',
        '## Próximos hitos\n\n```mermaid\ntimeline\n  title Próxima entrega del portal\n  2 dic : Corregir navegación\n  4 dic : Probar accesibilidad\n  7 dic : Validar con Operaciones\n```',
      ].join('\n\n'),
    },
    {
      id: 'example-support-minute', projectId: support, title: 'Seguimiento de solicitudes de servicio', meetingDate: '2026-11-24',
      createdAt: now - 1000, updatedAt: now - 1000, template: 'Minuta ejecutiva', images: [],
      content: [
        '> Minuta de ejemplo con datos ficticios. Puedes editarla, pedir ajustes o exportarla.',
        '## Resumen ejecutivo\n\nEl equipo redujo las solicitudes abiertas de 18 a 9 durante cuatro semanas. Se acordó mantener la revisión diaria de solicitudes de alta prioridad.',
        '```chart\n{"type":"line","title":"Solicitudes abiertas por semana","unit":"solicitudes","data":[{"label":"Semana 1","value":18},{"label":"Semana 2","value":15},{"label":"Semana 3","value":12},{"label":"Semana 4","value":9}]}\n```',
        '## Decisiones\n\n- Conservar el canal de escalamiento vigente.\n- Registrar el motivo de reapertura en cada solicitud que vuelva a la cola.',
        '## Acuerdos y responsables\n\nLuis Rivera actualizará la guía de escalamiento. Marta Luna revisará las solicitudes reabiertas y compartirá los hallazgos en la próxima sesión.',
        '## Próxima revisión\n\n```mermaid\ntimeline\n  title Seguimiento de la mesa de servicio\n  30 nov : Actualizar la guía\n  2 dic : Revisar reaperturas\n  4 dic : Presentar hallazgos\n```',
      ].join('\n\n'),
    },
  ];
  return { projects, minutes };
}
