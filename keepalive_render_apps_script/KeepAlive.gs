/**
 * Keep-alive del Diagnóstico PCA™ en Render — Talento Impulsa Consulting
 *
 * Por qué existe: el plan gratuito de Render apaga el servidor después de
 * 15 minutos sin tráfico, y despertarlo tarda ~50 s. Con tráfico pago
 * (Meta Ads / IG promocionado) esa espera es perder el clic. Este script le
 * pega a /health cada 10 minutos para que no llegue a dormirse.
 *
 * Es un proyecto de Apps Script SEPARADO del relay de mail, a propósito:
 * así no se tocan los permisos ni la implementación del relay, que está en
 * producción.
 *
 * Límite a tener en cuenta: Render da 750 horas gratis por mes POR WORKSPACE
 * (sumando todos los servicios gratis). Despierto 24/7 un mes de 30 días
 * consume 720 h; si hay otro servicio gratis en el workspace, se agota el
 * cupo y Render suspende los servicios gratis hasta el mes siguiente. Por
 * eso el ping solo corre en una franja horaria (HORA_INICIO a HORA_FIN). Fuera
 * de esa franja el servidor se duerme y, si entra alguien, la página igual
 * lo despierta sola (ping a /health al cargar + reintentos), solo que tarda.
 *
 * Si /health falla FALLOS_PARA_AVISAR veces seguidas, manda UN mail de aviso a
 * AVISAR_A, y otro cuando vuelve a responder. Nada más (no llena la casilla).
 *
 * Instalación (una sola vez, desde la cuenta hola@talentoimpulsa.com.ar):
 *  1. script.google.com → Nuevo proyecto → nombrarlo
 *     "Keep-alive Diagnóstico PCA".
 *  2. Pegar este archivo en Código.gs (reemplazando lo que haya).
 *  3. Configuración del proyecto (engranaje) → tildar "Mostrar el archivo de
 *     manifiesto appsscript.json" → pegar el appsscript.json de esta carpeta.
 *  4. Elegir la función instalarKeepAlive en la barra de arriba → Ejecutar →
 *     aceptar los permisos. Crea el activador cada 10 minutos y hace un primer
 *     ping. En "Registro de ejecución" tiene que decir "Activador instalado".
 *
 * Al terminar la pauta: ejecutar quitarKeepAlive() (borra el activador).
 * Para ver cómo viene: ejecutar verEstado(), o mirar "Ejecuciones" (menú
 * izquierdo) — cada ping queda registrado con el código y el tiempo.
 */

var URL_HEALTH = 'https://pca-diagnostico-api.onrender.com/health';

// Franja horaria (hora de Buenos Aires, según appsscript.json) en la que se
// mantiene despierto. HORA_FIN es exclusiva: 7 y 24 = de 07:00 a 23:59.
// Para 24/7 poner HORA_INICIO = 0 y HORA_FIN = 24 (solo si en Render no hay
// otro servicio gratis en el mismo workspace).
var HORA_INICIO = 7;
var HORA_FIN = 24;

var MINUTOS_ENTRE_PINGS = 10;   // tiene que ser menor a 15 (Render duerme a los 15)
var FALLOS_PARA_AVISAR = 3;     // 3 fallos seguidos = ~30 min caído
var AVISAR_A = 'hola@talentoimpulsa.com.ar';

var PROP_FALLOS = 'KEEPALIVE_FALLOS_SEGUIDOS';
var PROP_AVISADO = 'KEEPALIVE_AVISO_ENVIADO';
var PROP_ULTIMO = 'KEEPALIVE_ULTIMO_RESULTADO';


/** Lo llama el activador cada 10 minutos. */
function pingRender() {
  var hora = Number(Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'H'));
  if (hora < HORA_INICIO || hora >= HORA_FIN) {
    return; // fuera de franja: dejamos que Render lo duerma
  }

  var props = PropertiesService.getScriptProperties();
  var inicio = Date.now();
  var codigo = 0;
  var detalle = '';

  try {
    var resp = UrlFetchApp.fetch(URL_HEALTH, {
      method: 'get',
      muteHttpExceptions: true,
      followRedirects: true,
      headers: { 'Cache-Control': 'no-cache' }
    });
    codigo = resp.getResponseCode();
    detalle = String(resp.getContentText() || '').slice(0, 120);
  } catch (err) {
    detalle = String(err && err.message ? err.message : err).slice(0, 200);
  }

  var segundos = ((Date.now() - inicio) / 1000).toFixed(1);
  var ok = codigo === 200;
  var resumen = (ok ? 'OK' : 'FALLÓ') + ' · HTTP ' + codigo + ' · ' + segundos + ' s · ' +
      Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'dd/MM HH:mm');
  props.setProperty(PROP_ULTIMO, resumen + (ok ? '' : ' · ' + detalle));
  console.log(resumen + (ok ? '' : ' · ' + detalle));

  if (ok) {
    if (props.getProperty(PROP_AVISADO) === 'si') {
      avisar_('Diagnóstico PCA: Render volvió a responder',
        'El servidor del Diagnóstico PCA volvió a responder.\n\n' + resumen);
    }
    props.setProperty(PROP_FALLOS, '0');
    props.deleteProperty(PROP_AVISADO);
    return;
  }

  var fallos = Number(props.getProperty(PROP_FALLOS) || '0') + 1;
  props.setProperty(PROP_FALLOS, String(fallos));

  if (fallos >= FALLOS_PARA_AVISAR && props.getProperty(PROP_AVISADO) !== 'si') {
    avisar_('⚠ Diagnóstico PCA: Render no responde',
      'El keep-alive no pudo llegar a ' + URL_HEALTH + ' ' + fallos +
      ' veces seguidas (unos ' + (fallos * MINUTOS_ENTRE_PINGS) + ' minutos).\n\n' +
      'Último intento: ' + resumen + '\nDetalle: ' + detalle + '\n\n' +
      'Qué revisar:\n' +
      ' 1. dashboard.render.com → el servicio pca-diagnostico-api → Logs / Events.\n' +
      ' 2. Si dice que se agotaron las horas gratis del mes, el servicio queda\n' +
      '    suspendido hasta el mes que viene: hay que pasarlo a Starter.\n' +
      ' 3. Abrir https://talentoimpulsa.com.ar/diagnostico y ver si carga.\n\n' +
      'Te aviso de nuevo cuando vuelva a responder.');
    props.setProperty(PROP_AVISADO, 'si');
  }
}


/** Ejecutar UNA vez a mano: crea el activador y hace un primer ping. */
function instalarKeepAlive() {
  borrarActivadores_();
  ScriptApp.newTrigger('pingRender')
    .timeBased()
    .everyMinutes(MINUTOS_ENTRE_PINGS)
    .create();
  PropertiesService.getScriptProperties().setProperty(PROP_FALLOS, '0');
  console.log('Activador instalado: pingRender cada ' + MINUTOS_ENTRE_PINGS +
      ' min, de ' + HORA_INICIO + ':00 a ' + (HORA_FIN - 1) + ':59.');
  pingRender();
  verEstado();
}


/** Ejecutar al terminar la pauta: borra el activador. */
function quitarKeepAlive() {
  var n = borrarActivadores_();
  console.log('Activadores borrados: ' + n + '. Render vuelve a dormirse solo.');
}


/** Muestra en el registro cómo viene el keep-alive. */
function verEstado() {
  var props = PropertiesService.getScriptProperties();
  var activos = ScriptApp.getProjectTriggers().filter(function (t) {
    return t.getHandlerFunction() === 'pingRender';
  }).length;
  console.log('Activadores pingRender: ' + activos);
  console.log('Último resultado: ' + (props.getProperty(PROP_ULTIMO) || '(todavía ninguno)'));
  console.log('Fallos seguidos: ' + (props.getProperty(PROP_FALLOS) || '0'));
}


function borrarActivadores_() {
  var borrados = 0;
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'pingRender') {
      ScriptApp.deleteTrigger(t);
      borrados++;
    }
  });
  return borrados;
}


function avisar_(asunto, cuerpo) {
  try {
    // GmailApp y no MailApp: desde esta casilla Gmail rechazaba lo enviado
    // con MailApp (ver relay_mail_apps_script/Codigo.gs).
    GmailApp.sendEmail(AVISAR_A, asunto, cuerpo, { name: 'Keep-alive Diagnóstico PCA' });
  } catch (err) {
    console.error('No se pudo mandar el aviso: ' + err);
  }
}
