import { useEffect, useRef } from "react";

const ConvertVideoViewer = ({ currentPatient, currentVideo }) => {
  const videoElement = useRef(null);
  const video = currentPatient?.videos[currentVideo];

  useEffect(() => {
    if (!video || !videoElement.current) return undefined;

    const objectUrl = URL.createObjectURL(video);
    const element = videoElement.current;
    element.src = objectUrl;
    return () => {
      URL.revokeObjectURL(objectUrl);
      element.removeAttribute("src");
    };
  }, [video]);

  return (
    <main className="misv-viewer-wrapper">
      <div className="misv-viewer">
        {video && (
          <video
            ref={videoElement}
            className="misv-image"
            controls
            autoPlay
          />
        )}

        {currentPatient && !video && <div>No Data</div>}
      </div>
    </main>
  );
};

export default ConvertVideoViewer;
