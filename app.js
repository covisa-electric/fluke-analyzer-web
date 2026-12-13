const connectButton = document.getElementById("connectButton");
const statusText = document.getElementById("statusText");

let port = null;

//main funtion for connection with web serial
async function connect() {

  //Verification of API web serial
  if (!("serial" in navigator)) {
    statusText.textContent = "Este navegador no soporta Web Serial. Usa Chrome o Edge.";
    return;
  }

  //Connection with serial port selected for user
  try {
    port = await navigator.serial.requestPort();
    await port.open({ baudRate: 57600 });
    await port.setSignals({ dataTerminalReady: true, requestToSend: true });
    statusText.textContent = "Conectado a 57600 baudios";
  } catch (error) {
    statusText.textContent = "Error: " + error.message;
    console.error(error);
  }
}

connectButton.addEventListener("click", connect);
