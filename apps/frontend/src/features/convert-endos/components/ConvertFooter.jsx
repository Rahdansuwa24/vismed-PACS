const ConvertFooter = ({
  currentPatient,
  currentVideo,
  handleUpload,
  handleSave,
  next,
  prev,
  isUploading,
  uploadNotice,
}) => {
  return (
    <footer className="misv-footer">
      <div className="misv-viewer-controls">
        <button className="misv-nav-btn" onClick={prev} disabled={isUploading}>
          Previous
        </button>

        <span className="misv-img-count">
          Video {currentPatient ? currentVideo + 1 : 0} /{" "}
          {currentPatient ? currentPatient.videos.length : 0}
        </span>

        <button className="misv-nav-btn" onClick={next} disabled={isUploading}>
          Next
        </button>
      </div>

      <label
        className="misv-upload-btn"
        aria-disabled={isUploading}
      >
        {isUploading ? "Uploading..." : "Upload"}
        <input
          type="file"
          accept="video/*,.avi,.mkv,.mov,.mp4,.mpeg,.mpg,.webm,.wmv"
          onChange={handleUpload}
          disabled={isUploading}
          multiple
          hidden
        />
      </label>

      <button
        className="misv-save-btn"
        onClick={handleSave}
        disabled={isUploading}
      >
        {isUploading ? "Sending to PACS..." : "Save to Patient Record"}
      </button>
      {uploadNotice && (
        <p
          role={uploadNotice.type === "error" ? "alert" : "status"}
          className={`misv-message misv-message-${uploadNotice.type}`}
        >
          {uploadNotice.text}
        </p>
      )}
    </footer>
  );
};

export default ConvertFooter;
