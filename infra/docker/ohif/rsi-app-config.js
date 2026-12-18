window.config = {
  routerBasename: "/ohif/",
  showStudyList: true,
  extensions: [],
  modes: [],
  customizationService: ["@ohif/extension-default.customizationModule.theme"],
  showWarningMessageForCrossOrigin: true,
  showCPUFallbackMessage: true,
  showLoadingIndicator: true,
  showCine: true,
  strictZSpacingForVolumeViewport: true,
  maxNumberOfWebWorkers: 3,
  showErrorPage: true,
  defaultDataSourceName: "orthanc",
  dataSources: [
    {
      namespace: "@ohif/extension-default.dataSourcesModule.dicomweb",
      sourceName: "orthanc",
      friendlyName: "Orthanc DICOMweb Server",
      configuration: {
        name: "DCM4CHEE",
        wadoUriRoot: "/dicom-web",
        qidoRoot: "/dicom-web",
        wadoRoot: "/dicom-web",
        qidoSupportsIncludeField: true,
        supportsReject: true,
        imageRendering: "wadors",
        thumbnailRendering: "wadors",
        enableStudyLazyLoad: true,
        supportsFuzzyMatching: true,
        supportsWildcard: true,
        dicomUploadEnabled: true,
        singlepart: "bulkdata,pdf,video",
        omitQuotationForMultipartRequest: true,
        bulkDataURI: {
          enabled: true,
          relativeResolution: "studies",
          transform: (uri) =>
            uri
              .replace(/^https?:\/\/[^/]+/, "")
              .replace(/^\/dicom-web\/studies\/[^/]+\//, ""),
        },
      },
    },
  ],
  whiteLabeling: {
    createLogoComponentFn: function (React) {
      const baseUrl = (window.PUBLIC_URL || "/").replace(/\/$/, "");
      return React.createElement(
        "div",
        { className: "flex items-center gap-2.5" },
        [
          React.createElement("img", {
            key: "logo",
            src: `${baseUrl}/logo-app/rsi-surabaya-logo.png`,
            alt: "Logo RSI Surabaya",
            className: "h-8 w-8 rounded bg-white/95 p-0.5 object-contain",
          }),
          React.createElement(
            "span",
            {
              key: "text",
              className:
                "text-foreground text-base font-bold tracking-wide whitespace-nowrap",
            },
            "RSI SURABAYA"
          ),
        ]
      );
    },
  },
};
