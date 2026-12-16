-- Database-backed modalities are managed through Orthanc's internal REST API.
function Initialize()
  local modality = {
    AET = 'MCPSCU',
    Host = 'dicom-gateway',
    Port = 4242,
    AllowEcho = true,
    AllowFind = true,
    AllowGet = true,
    AllowMove = false,
    AllowStore = false,
    AllowFindWorklist = false
  }
  RestApiPut('/modalities/MCPSCU', DumpJson(modality))
end
